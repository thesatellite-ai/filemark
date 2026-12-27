import { statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { extractTasks, type Task } from "@filemark/tasks/pure";
import { extractFrontmatter, frontmatterLineOffset } from "../../../../../packages/mdx-viewer/src/frontmatterParse";
import type { FileAddress, Project } from "../../shared/contract";
import { linkBases, parseLink, pictureIn } from "../../shared/linkRules";
import type { CheckAnswer, CheckProblem, CheckRule } from "../../shared/requests/review";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { readProjectFile } from "../files";
import { ProjectReader } from "../links";
import { log } from "../log";
import { MAX_SEARCH_BYTES } from "../search";
import { tooLarge } from "../tasks";
import { diagramFaults } from "./diagrams";
import { checkText } from "./rules";

/**
 * The document check: what a reader would see broken, found without a window.
 * It works the same with the app closed. Everything is read from the disk.
 */

interface Doc {
  path: string;
  entry: FileAddress;
  tasks: { task: Task; line: number }[];
}

/** `at`: a file, a folder, or null for the whole project. */
export async function runCheck(c: CommandContext, project: Project, at: string | null): Promise<CheckAnswer> {
  const reader = await ProjectReader.open(c, project);
  const all = reader.documents();
  let docs = all;
  if (at !== null) {
    const kind = statSync(at, { throwIfNoEntry: false });
    if (!kind) throw new UserError("not_found", c.namedProject(at) ?? `Nothing is at ${at}`);
    if (kind.isDirectory()) docs = all.filter((d) => d.path.startsWith(`${at}/`));
    else {
      docs = all.filter((d) => d.path === at);
      if (!docs.length) {
        if (!/\.(md|mdx|markdown)$/i.test(at)) throw new UserError("not_supported", `Only markdown documents are checked, not ${extname(at) || "this kind of file"}: ${at}`);
        docs = [{ entry: c.locate(at, project).address, path: at }];
      }
    }
  }
  const problems: CheckProblem[] = [];
  const add = (doc: { path: string; entry: FileAddress }, line: number, rule: CheckRule, message: string): void =>
    void problems.push({ path: doc.path, file: { folderId: doc.entry.folderId, relPath: doc.entry.relPath }, line, rule, message });
  const diagrams: { doc: Doc; line: number; source: string }[] = [];
  const read: Doc[] = [];
  const skipped: CheckAnswer["skipped"] = [];
  /** Links from a copy that has only a part of its repository. */
  const outside: { doc: Doc; line: number; path: string; message: string }[] = [];

  for (const { path, entry } of docs) {
    const text = await textOf(path, (reason) => skipped.push({ path, reason }));
    if (text === null) continue;
    const doc: Doc = { path, entry, tasks: tasksOf(text) };
    read.push(doc);
    const found = checkText(text);
    for (const f of found.faults) add(doc, f.line, f.rule, f.message);
    for (const d of found.diagrams) diagrams.push({ doc, ...d });
    for (const p of found.pictures) {
      const why = pictureFault(c, reader, project, entry, p.src);
      if (why) add(doc, p.line, "picture", why);
    }
    for (const row of await reader.rows({ entry, path })) {
      if (found.live[row.line - 1] === false) continue;
      if (row.kind === "broken") {
        const message = `The link ${row.href} leads to nothing: ${row.path ?? "no such file"}`;
        if (row.path && copyRoot(c, project, entry)) outside.push({ doc, line: row.line, path: row.path, message });
        else add(doc, row.line, "link", message);
      }
      if (row.kind === "missing-heading") add(doc, row.line, "heading", `The link ${row.href} names a heading that is not in ${row.path && row.path !== path ? row.path : "this document"}`);
    }
    const ids = new Map<string, number>();
    for (const { task, line } of doc.tasks) {
      // A label written the wrong way, which the parser is quite sure of.
      for (const d of task.diagnostics) add(doc, line, "task", d.message);
      if (!task.stableId) continue;
      const first = ids.get(task.stableId);
      if (first === undefined) ids.set(task.stableId, line);
      else add(doc, line, "task", `^${task.stableId} names two tasks; the first is on line ${first}.`);
    }
  }
  for (const folder of project.folders) {
    const links = outside.filter((o) => o.doc.entry.folderId === folder.id);
    if (!links.length) continue;
    // Right on GitHub: the file is in the repository, only not in this copy.
    const known = await c.github.inRepository(folder, [...new Set(links.map((l) => l.path))]);
    for (const l of links) if (!known.has(l.path)) add(l.doc, l.line, "link", l.message);
  }
  await checkBlockers(read, all, add);
  try {
    for (const f of await diagramFaults(diagrams.map((d) => d.source))) {
      const d = diagrams[f.index]!;
      add(d.doc, f.line === null ? d.line : d.line + f.line - 1, "diagram", f.message);
    }
  } catch (err) {
    throw new UserError("internal", `The diagrams could not be checked: ${err instanceof Error ? err.message : String(err)}`);
  }
  problems.sort((a, b) => a.path.localeCompare(b.path, "en", { numeric: true }) || a.line - b.line);
  return { project: project.name, documents: read.length, diagrams: diagrams.length, problemCount: problems.length, problems, skipped };
}

/** The text of a document; null when it can't be read or is too large, which
 *  `skip` is told. */
async function textOf(path: string, skip?: (reason: string) => void): Promise<string | null> {
  try {
    const bytes = await readProjectFile(path);
    if (bytes.length > MAX_SEARCH_BYTES) {
      skip?.(tooLarge(bytes.length));
      return null;
    }
    return bytes.toString("utf8");
  } catch (err) {
    log("warn", `Could not read ${path}`, err);
    return null;
  }
}

function tasksOf(text: string): Doc["tasks"] {
  if (!/^[ \t>]*[-*+][ \t]+\[.\]/m.test(text)) return [];
  try {
    const { body } = extractFrontmatter(text);
    const offset = frontmatterLineOffset(text);
    return extractTasks(body).map((task) => ({ task, line: (task.line ?? 0) + offset }));
  } catch {
    return [];
  }
}

/** `after:` a task that no document of the project has. */
async function checkBlockers(docs: readonly Doc[], all: readonly { path: string }[], add: (doc: Doc, line: number, rule: CheckRule, message: string) => void): Promise<void> {
  const asked = docs.flatMap((doc) => doc.tasks.flatMap(({ task, line }) => task.dependencies.filter((d) => d.relation === "after").flatMap((d) => d.ids.map((id) => ({ doc, line, id })))));
  if (!asked.length) return;
  const known = new Set(docs.flatMap((d) => d.tasks.flatMap(({ task }) => task.stableId ?? [])));
  const seen = new Set(docs.map((d) => d.path));
  for (const { path } of all) {
    if (asked.every((a) => known.has(a.id))) return;
    if (seen.has(path)) continue;
    const text = await textOf(path);
    if (text) for (const { task } of tasksOf(text)) if (task.stableId) known.add(task.stableId);
  }
  for (const { doc, line, id } of asked) if (!known.has(id)) add(doc, line, "task", `after:${id} names a task that is not in this project.`);
}

/** The top of the copy from GitHub a file is in. */
const copyRoot = (c: CommandContext, project: Project, entry: FileAddress): string | null => {
  const folder = project.folders.find((f) => f.id === entry.folderId);
  return folder ? c.github.rootOf(folder) : null;
};

/** The places the viewer looks at for a picture or a data file; it reads only
 *  from the project's folders, and from the rest of a copy from GitHub. */
function pictureFault(c: CommandContext, reader: ProjectReader, project: Project, entry: FileAddress, src: string): string | null {
  if (/^(https?:|data:|blob:|\/\/)/i.test(src)) return null;
  const source = reader.links.sourceOf(entry);
  const link = parseLink(src);
  if (!source || link.kind !== "path") return null;
  const root = copyRoot(c, project, entry);
  const bases = linkBases(link.path, source);
  if (root && link.path.startsWith("/")) bases.push(join(root, link.path));
  const there = bases.filter((b) => statSync(b, { throwIfNoEntry: false })?.isFile());
  if (!there.length) return `${src} is not there: ${bases[0] ?? dirname(src)}`;
  const shown = (path: string): boolean => Boolean(pictureIn(project.folders, path)?.relPath) || (root !== null && path.startsWith(`${root}/`));
  return there.some(shown) ? null : `${src} is outside the project's folders, so it is not shown: ${there[0]}`;
}

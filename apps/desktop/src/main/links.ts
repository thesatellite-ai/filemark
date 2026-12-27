import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { extractLinks, hasHeading, headingIds } from "../../../../packages/mdx-viewer/src/fileLinks";
import type { FileAddress, OpenTarget, Project } from "../shared/contract";
import { cleanPath, fileTries, indexFile, parseLink, type PathAnswer, ProjectLinks, type Resolution, wikilinkHref } from "../shared/linkRules";
import type { Backlink, BrokenLink, LinkCall, LinkCallAnswer, LinkRow, LinksCheck } from "../shared/requests/links";
import { addFolders, openFile } from "./commands/core";
import type { CommandContext } from "./commands/handlers";
import { UserError } from "./errors";
import { isRenderable } from "./fileRules";
import { readProjectFile } from "./files";
import { updateLinks } from "./linkMoves";
import { log } from "./log";
import { showInFinder } from "./screen";

/**
 * Links between files, where they need the disk: every path outside a
 * window's folders, and the command line. The rules are in shared/linkRules.ts.
 *
 * A link comes from a document, which anyone may have written. So a path is
 * only ever looked at here (cleaned, then checked on disk where symlinks are
 * followed), a file is opened only when Filemark can show it, anything else is
 * at most shown in Finder, and nothing is ever run.
 */

const MAX_ASKS = 500;
const MAX_PATH = 4096;
const MARKDOWN = /\.(md|mdx|markdown)$/i;
/** Kinds whose `#heading` is checked against the document it points into. */
const HAS_HEADINGS = new Set<LinkRow["kind"]>(["file", "project", "outside", "here"]);

/** Absolute and clean, or an error: these come from a window's page. A window
 *  does not know the home folder, so "~/x" is filled in here. */
function checkPaths(paths: unknown): string[] {
  if (!Array.isArray(paths) || paths.length === 0 || paths.length > 4) throw new UserError("invalid", "A link needs one to four paths.");
  return paths.map((p) => {
    if (typeof p !== "string" || p.includes("\0") || p.length > MAX_PATH) throw new UserError("invalid", "A link path must be absolute.");
    const path = p === "~" || p.startsWith("~/") ? homedir() + p.slice(1) : p;
    if (!isAbsolute(path)) throw new UserError("invalid", "A link path must be absolute.");
    return cleanPath(path);
  });
}

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

/**
 * `filemark open` reads its file the way a click reads a link: "a.md#Setup",
 * "a.md#L12", "a%20b.md", "./guide" for guide.md, a folder for its README.
 * A file that exists under the name as typed always wins. Whatever finds
 * nothing goes to openFile as typed, for its usual message.
 */
export function followPath(c: CommandContext, path: string, target: OpenTarget, raise: boolean): ReturnType<typeof openFile> {
  const link = isFile(path) ? null : parseLink(path);
  if (link?.kind !== "path" || !isAbsolute(link.path)) return openFile(c, path, target, raise);
  const answer = answerPaths(c, [cleanPath(link.path)]);
  const at = answer.kind === "file" || answer.kind === "other" ? answer.path : path;
  return openFile(c, at, { ...link.target, ...target }, raise);
}

/** What is on disk at the first of these places that has something. */
export function answerPaths(c: CommandContext, paths: string[]): PathAnswer {
  for (const base of paths) {
    for (const tried of fileTries(base)) if (isFile(tried)) return fileAnswer(c, tried);
    if (statSync(base, { throwIfNoEntry: false })?.isDirectory()) {
      let names: string[] = [];
      try {
        names = readdirSync(base, { withFileTypes: true }).filter((e) => e.isFile() || e.isSymbolicLink()).map((e) => e.name);
      } catch {
        /* not readable: shown as a folder */
      }
      const index = indexFile(names.filter((n) => isFile(`${base}/${n}`)));
      if (index) return fileAnswer(c, `${base}/${index}`);
      const place = where(c, base);
      return { kind: "folder", path: base, ...place };
    }
  }
  return { kind: "missing", looked: paths[0] ?? "" };
}

function fileAnswer(c: CommandContext, path: string): PathAnswer {
  if (!isRenderable(path)) return { kind: "other", path };
  return { kind: "file", path, ...where(c, path) };
}

/** The project that has it, as `filemark open` would choose. */
function where(c: CommandContext, path: string): { project: { id: string; name: string } | null; file: FileAddress | null } {
  try {
    const { project, address } = c.locate(path);
    return { project: { id: project.id, name: project.name }, file: address };
  } catch {
    return { project: null, file: null };
  }
}

/** A window's question about paths outside its folders. */
export async function linkCall<C extends LinkCall>(c: CommandContext, project: Project, call: C): Promise<LinkCallAnswer[C["cmd"]]> {
  type Out = LinkCallAnswer[C["cmd"]];
  switch (call.cmd) {
    case "check": {
      if (!Array.isArray(call.asks) || call.asks.length > MAX_ASKS) throw new UserError("invalid", "Too many links at once.");
      return call.asks.map((paths) => answerPaths(c, checkPaths(paths))) as Out;
    }
    case "open": {
      const answer = answerPaths(c, checkPaths(call.paths));
      if (answer.kind !== "file") throw new UserError("not_found", notShown(answer));
      if (!answer.project) {
        if (!call.addFolder) throw new UserError("not_found", `This file is not in a project: ${answer.path}`);
        await addFolders(c, project, [dirname(answer.path)]);
      }
      await openFile(c, answer.path, call.target, !call.background);
      return answer as Out;
    }
    case "reveal": {
      const answer = answerPaths(c, checkPaths(call.paths));
      if (answer.kind === "missing") throw new UserError("not_found", notShown(answer));
      showInFinder(answer.path);
      return answer as Out;
    }
    case "moved":
    case "update": {
      // A window speaks only for moves into its own folders.
      const inside = (path: unknown) => typeof path === "string" && project.folders.some((f) => path === f.path || path.startsWith(`${f.path}/`));
      if (!Array.isArray(call.moves) || !call.moves.every((m: { to?: unknown } | null) => inside(m?.to))) throw new UserError("invalid", "A move must end in this project.");
      return (await updateLinks(c, call.moves, call.cmd === "update")) as Out;
    }
    default:
      throw new UserError("invalid", "Unknown link call.");
  }
}

function notShown(answer: PathAnswer): string {
  return answer.kind === "missing" ? `Nothing is at ${answer.looked}` : `Filemark can't show ${answer.path}`;
}

/** The project's documents and how links in them resolve, for the command line. */
export class ProjectReader {
  private readonly answers = new Map<string, PathAnswer>();
  /** Heading ids of documents a link points into; null when not a document. */
  private readonly headings = new Map<string, Promise<Set<string> | null>>();

  private constructor(
    private readonly c: CommandContext,
    readonly project: Project,
    readonly links: ProjectLinks,
    readonly files: { entry: FileAddress; path: string }[],
  ) {}

  static async open(c: CommandContext, project: Project): Promise<ProjectReader> {
    const files = await c.files(project);
    const links = new ProjectLinks(project.folders, files.map((f) => f.entry), homedir());
    return new ProjectReader(c, project, links, files);
  }

  documents(): { entry: FileAddress; path: string }[] {
    return this.files.filter((f) => MARKDOWN.test(f.entry.relPath));
  }

  async rows(file: { entry: FileAddress; path: string }): Promise<LinkRow[]> {
    let text: string;
    try {
      text = (await readProjectFile(file.path)).toString("utf8");
    } catch (err) {
      log("warn", `Could not read ${file.path}`, err);
      return [];
    }
    const own = headingIds(text);
    const rows = extractLinks(text).map((found): LinkRow => {
      const href = found.kind === "wiki" ? `[[${found.target}]]` : found.href;
      const resolved = this.links.resolve(found.kind === "wiki" ? wikilinkHref(found.target) : found.href, file.entry);
      const label = found.kind === "wiki" ? (found.label ?? found.target) : found.label;
      return { line: found.line, href, label, ...this.describe(resolved) };
    });
    for (const row of rows) {
      const heading = row.target.heading;
      if (!heading || !HAS_HEADINGS.has(row.kind)) continue;
      const ids = row.kind === "here" ? own : row.path && (await this.headingsOf(row.path));
      if (ids && !hasHeading(ids, heading)) row.kind = "missing-heading";
    }
    return rows;
  }

  private headingsOf(path: string): Promise<Set<string> | null> {
    if (!MARKDOWN.test(path)) return Promise.resolve(null);
    let ids = this.headings.get(path);
    if (!ids) {
      ids = readProjectFile(path).then(
        (bytes) => headingIds(bytes.toString("utf8")),
        () => null,
      );
      this.headings.set(path, ids);
    }
    return ids;
  }

  private describe(r: Resolution): Omit<LinkRow, "line" | "href" | "label"> {
    const none = { path: null, project: null, target: {}, choices: [] };
    switch (r.kind) {
      case "web":
        return { ...none, kind: "web", path: r.url };
      case "ignore":
        return { ...none, kind: "other" };
      case "here":
        return { ...none, kind: "here", target: r.target };
      case "file":
        return { ...none, kind: "file", path: this.links.pathOf(r.file), target: r.target };
      case "folder":
        return { ...none, kind: "folder", path: this.links.pathOf(r.file) };
      case "choose":
        return { ...none, kind: "choose", target: r.target, choices: r.files.map((f) => this.links.pathOf(f) ?? f.relPath) };
      case "missing":
        return { ...none, kind: "broken", path: r.looked };
      case "ask": {
        const key = r.paths.join("\n");
        const answer = this.answers.get(key) ?? answerPaths(this.c, r.paths);
        this.answers.set(key, answer);
        if (answer.kind === "missing") return { ...none, kind: "broken", path: answer.looked };
        if (answer.kind === "other") return { ...none, kind: "other", path: answer.path };
        const mine = answer.project?.id === this.project.id;
        const kind = answer.kind === "folder" ? "folder" : !answer.project ? "outside" : mine ? "file" : "project";
        return { ...none, kind, path: answer.path, project: mine ? null : (answer.project?.name ?? null), target: answer.kind === "file" ? r.target : {} };
      }
    }
  }
}

export async function fileLinks(c: CommandContext, path: string, from: boolean): Promise<{ path: string; project: string; links: LinkRow[] } | { path: string; project: string; from: Backlink[] }> {
  const { project, address } = c.locate(path);
  const reader = await ProjectReader.open(c, project);
  const own = reader.files.find((f) => f.entry.folderId === address.folderId && f.entry.relPath === address.relPath);
  if (!from) {
    if (!isFile(path)) throw new UserError("not_found", `File not found: ${path}`);
    if (!MARKDOWN.test(path)) return { path, project: project.name, links: [] };
    return { path, project: project.name, links: await reader.rows(own ?? { entry: address, path }) };
  }
  const target = cleanPath(reader.links.pathOf(address) ?? path);
  const out: Backlink[] = [];
  for (const doc of reader.documents()) {
    if (doc === own) continue;
    for (const row of await reader.rows(doc)) {
      if (row.kind === "file" && row.path === target) out.push({ path: doc.path, line: row.line, href: row.href });
    }
  }
  return { path, project: project.name, from: out };
}

export async function checkLinks(c: CommandContext, project: Project): Promise<LinksCheck> {
  const reader = await ProjectReader.open(c, project);
  const broken: BrokenLink[] = [];
  let links = 0;
  const documents = reader.documents();
  for (const doc of documents) {
    for (const row of await reader.rows(doc)) {
      links++;
      if (row.kind === "broken") broken.push({ path: doc.path, line: row.line, href: row.href, kind: "missing-file", looked: row.path ?? "", heading: null });
      if (row.kind === "missing-heading") broken.push({ path: doc.path, line: row.line, href: row.href, kind: "missing-heading", looked: row.path ?? doc.path, heading: row.target.heading ?? "" });
    }
  }
  return { project: project.name, documents: documents.length, links, brokenCount: broken.length, broken };
}


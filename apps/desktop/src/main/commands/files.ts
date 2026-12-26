import { stat } from "node:fs/promises";
import { basename } from "node:path";
import { buildShareUrl, URL_LIMIT } from "../../../../chrome-ext/src/app/playground";
import { LINKS } from "../../../../chrome-ext/src/lib/links";
import type { FileAddress, Project } from "../../shared/contract";
import type { CoreRequest } from "../../shared/requests/core";
import { MARKS_KEY, RECENT_KEY } from "../../shared/shelfKeys";
import { UserError } from "../errors";
import { isRenderable } from "../fileRules";
import { readProjectFile } from "../files";
import { findHeadings } from "../headings";
import { openOutside, openWithDefaultApp, showInFinder } from "../screen";
import { tasksIn } from "../tasks";
import { groupsWith } from "../tabGroups";
import type { CommandContext, Handlers } from "./handlers";


type Mark = { starred?: boolean; tags?: string[] };
export type FileRequest = Extract<CoreRequest, { cmd: `file.${"show" | "text" | "headings" | "star" | "starred" | "recent" | "finder" | "editor" | "link"}` }>;

/** The id the window gives a file in its library and its storage. */
const fileKey = (a: FileAddress): string => `${a.folderId}:${a.relPath}`;

function addressFromKey(key: string): FileAddress | null {
  const colon = key.indexOf(":");
  return colon > 0 ? { folderId: key.slice(0, colon), relPath: key.slice(colon + 1) } : null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Stored values are read with care: one entry of a shape this version
 *  doesn't know (a newer version wrote it) is passed over, not trusted. */
function marksOf(c: CommandContext, project: Project): Record<string, Mark> {
  const marks = c.state.shelf(project.id).value[MARKS_KEY];
  return isRecord(marks) ? (Object.fromEntries(Object.entries(marks).filter(([, mark]) => isRecord(mark))) as Record<string, Mark>) : {};
}

function recentOf(shelf: Record<string, unknown>): string[] {
  const keys = shelf[RECENT_KEY];
  return Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : [];
}

async function readText(path: string): Promise<string> {
  if (!isRenderable(path)) throw new UserError("not_supported", `Filemark can't show this kind of file: ${path}`);
  try {
    return (await readProjectFile(path)).toString("utf8");
  } catch (err) {
    throw new UserError("not_found", err instanceof Error && "code" in err && err.code === "ENOENT" ? `File not found: ${path}` : String((err as Error).message));
  }
}

/** Paths of files listed in the project's storage, in their order. */
function pathsOf(c: CommandContext, project: Project, keys: string[]): string[] {
  return keys.flatMap((key) => {
    const address = addressFromKey(key);
    const path = address && c.pathOf(project, address);
    return path ? [path] : [];
  });
}

export const filesHandlers: Handlers<FileRequest> = {
  async "file.show"(r, c) {
    const { project, address } = c.locate(r.path);
    const s = await stat(r.path).catch(() => null);
    if (!s?.isFile()) throw new UserError("not_found", `File not found: ${r.path}`);
    const text = isRenderable(r.path) ? await readText(r.path) : null;
    const session = c.state.session(project.id).value;
    return {
      path: r.path,
      name: basename(r.path),
      project: project.name,
      projectId: project.id,
      folder: project.folders.find((f) => f.id === address.folderId)?.path ?? null,
      relPath: address.relPath,
      size: s.size,
      modified: s.mtime.toISOString(),
      created: s.birthtime.toISOString(),
      starred: marksOf(c, project)[fileKey(address)]?.starred === true,
      groups: groupsWith(session, address).map((g) => g.name),
      headings: text === null ? 0 : findHeadings(text).length,
      tasks: text === null ? 0 : tasksIn({ path: r.path, relPath: address.relPath, text }).tasks.length,
    };
  },
  async "file.text"(r, c) {
    c.locate(r.path);
    return { path: r.path, text: await readText(r.path) };
  },
  async "file.headings"(r, c) {
    c.locate(r.path);
    return { path: r.path, headings: findHeadings(await readText(r.path)) };
  },
  async "file.star"(r, c) {
    const { project, address } = c.locate(r.path);
    if (!(await stat(r.path).catch(() => null))?.isFile()) throw new UserError("not_found", `File not found: ${r.path}`);
    const win = c.windows.forProject(project.id);
    // The open window keeps the marks in memory and would write over a change
    // made behind its back, so it makes the change itself.
    if (win) await c.ask(project, { ask: "star", file: address, starred: r.starred });
    else {
      const shelf = c.state.shelf(project.id);
      // Entries it can't read are written back as they were.
      const stored = shelf.value[MARKS_KEY];
      const marks: Record<string, unknown> = isRecord(stored) ? { ...stored } : {};
      const { starred: _, ...rest } = marksOf(c, project)[fileKey(address)] ?? {};
      const next = r.starred ? { ...rest, starred: true } : rest;
      if (Object.keys(next).length) marks[fileKey(address)] = next;
      else delete marks[fileKey(address)];
      shelf.value[MARKS_KEY] = marks;
      shelf.save();
    }
    return { path: r.path, project: project.name, starred: r.starred };
  },
  "file.starred"(r, c) {
    const project = c.find(r.project);
    const keys = Object.entries(marksOf(c, project)).flatMap(([key, mark]) => (mark.starred ? [key] : []));
    return { project: project.name, files: pathsOf(c, project, keys) };
  },
  async "file.recent"(r, c) {
    const project = c.find(r.project);
    const shelf = c.state.shelf(project.id);
    const keys = recentOf(shelf.value);
    if (r.clear) {
      if (c.windows.isOpen(project.id)) await c.ask(project, { ask: "recent.clear" });
      else {
        shelf.value[RECENT_KEY] = [];
        shelf.save();
      }
    }
    return { project: project.name, files: pathsOf(c, project, keys), cleared: r.clear };
  },
  async "file.finder"(r, c) {
    c.locate(r.path);
    if (!(await stat(r.path).catch(() => null))) throw new UserError("not_found", `File not found: ${r.path}`);
    showInFinder(r.path);
    return { path: r.path };
  },
  async "file.editor"(r, c) {
    c.locate(r.path);
    // The system opens a file with its default app, so only documents.
    if (!isRenderable(r.path)) throw new UserError("not_supported", `This kind of file can't be opened from here: ${r.path}`);
    if (!(await stat(r.path).catch(() => null))?.isFile()) throw new UserError("not_found", `File not found: ${r.path}`);
    await openWithDefaultApp(r.path);
    return { path: r.path };
  },
  async "file.link"(r, c) {
    c.locate(r.path);
    if (!/\.(md|mdx|markdown)$/i.test(r.path)) throw new UserError("not_supported", "Only markdown files can be shown in the web playground.");
    const url = await buildShareUrl(LINKS.playground, await readText(r.path));
    if (url.length > URL_LIMIT) throw new UserError("invalid", "This file is too large to share as a link.");
    if (r.open) await openOutside(url);
    return { path: r.path, url, opened: r.open };
  },
};

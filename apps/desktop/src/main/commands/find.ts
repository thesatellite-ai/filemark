import { statSync } from "node:fs";
import { join } from "node:path";
import type { FileAddress, FileChange, FileEntry, Project } from "../../shared/contract";
import type { FileResult, FindRequest, SearchBatch, SearchCall, SearchFolder, SearchQuery } from "../../shared/requests/find";
import { keeps, makeFilter, words, type FileFilter } from "../../shared/searchFilter";
import { PLAIN } from "../../shared/textMatch";
import { UserError } from "../errors";
import { MAX_READ_TEXT } from "../../shared/readLimit";
import { fairShare, MAX_SEARCH_BYTES, runSearch, searchFiles, type SearchHit, type SearchRun } from "../search";
import { tooLarge } from "../tasks";
import type { AppWindow } from "../windows";
import { folderScope, inFolder, isFolder, openFile, sidebarNames } from "./core";
import type { CommandContext, Handlers } from "./handlers";

/** The search panel shows at most this many lines. */
const PANEL_MAX_LINES = 20_000;
/** Searching every project, each project shows at least this many lines. */
const PANEL_MIN_SHARE = 2_000;
/** `find` lists at most this many lines of one file. */
const FIND_MAX_LINES = 100_000;

function filtered<F extends { entry: FileAddress }>(c: CommandContext, project: Project, files: F[], filter: FileFilter): F[] {
  const names = sidebarNames(c, project);
  return files.filter((f) => keeps(filter, names[f.entry.folderId] ?? "", f.entry.relPath));
}

function checkQuery(query: string): void {
  if (!query.trim()) throw new UserError("invalid", "The search text is empty.");
}

type Listed = { entry: FileEntry; path: string };

/** One project's part of a search of every project. */
interface ProjectPart {
  project: Project;
  files: Listed[];
  /** Its folders that are gone: named, not searched. */
  missing: string[];
}

/**
 * The files of every project, open or closed, `first` first, then in the
 * order of the project list. Only reads: a closed project is listed from disk
 * and stays closed, and no project is opened, reordered or changed.
 */
async function everyProject(c: CommandContext, keep: (project: Project, files: Listed[]) => Listed[], first?: Project, as: "on-disk" | "as-listed" = "on-disk"): Promise<ProjectPart[]> {
  const order = first ? [first, ...c.state.projects.filter((p) => p.id !== first.id)] : [...c.state.projects];
  return Promise.all(
    order.map(async (project) => {
      const missing = project.folders.filter((f) => !isFolder(f.path)).map((f) => f.path);
      const gone = new Set(project.folders.filter((f) => missing.includes(f.path)).map((f) => f.id));
      const files = (await c.files(project, as)).filter((f) => !gone.has(f.entry.folderId));
      return { project, files: keep(project, files), missing };
    }),
  );
}

const missingOf = (parts: ProjectPart[]): { project: string; path: string }[] => parts.flatMap((p) => p.missing.map((path) => ({ project: p.project.name, path })));

export const findHandlers: Handlers<FindRequest> = {
  async search(r, c) {
    checkQuery(r.query);
    if (!Number.isInteger(r.limit) || r.limit < 1) throw new UserError("invalid", "The limit must be 1 or more.");
    if (r.all) return searchAll(r, c);
    const project = c.find(r.project);
    const all = await c.files(project);
    const scoped = r.folder === undefined ? all : byFolderName(c, project, all, r.folder);
    const options = r.options ?? PLAIN;
    const files = filtered(c, project, scoped, makeFilter([], r.exclude ?? [], r.types ?? []));
    // Counts every hit, up to COUNT_MAX, to say how many there are, as --all does.
    const found = await searchFiles(files, r.query, COUNT_MAX, options);
    const total = found.hits.length;
    const totalExact = !found.truncated;
    const hits = found.hits.slice(0, r.limit);
    const truncated = hits.length < total || !totalExact;
    const more = !truncated ? null : totalExact ? `--limit ${total}` : "--folder, --type or --exclude";
    const result = { hits, truncated, skipped: found.skipped, total, totalExact, more };
    if (r.show) {
      c.windows.openProject(project, { raise: !r.background });
      const include = (r.types ?? []).map((t) => `*.${t.replace(/^\*?\./, "")}`).join(", ");
      // The panel searches exactly that folder, as "Search in this folder" does.
      const folder = r.folder === undefined ? undefined : panelFolder(c, project, r.folder);
      const scope = folder ? { scope: "folder" as const, folder } : { scope: "project" as const };
      await c.ask(project, { ask: "search.show", search: { query: r.query, options, include, exclude: (r.exclude ?? []).join(", "), ...scope } });
    }
    return result;
  },
  async find(r, c) {
    checkQuery(r.query);
    const { project, address } = c.locate(r.path);
    // Says clearly when the file is missing or of a kind Filemark can't show.
    if (r.show) await openFile(c, r.path, {}, !r.background);
    const size = statSync(r.path, { throwIfNoEntry: false });
    if (!size?.isFile()) throw new UserError("not_found", `Can't read ${r.path}: it is missing or not a file.`);
    if (size.size > MAX_SEARCH_BYTES) throw new UserError("not_supported", `Can't search ${r.path}: ${tooLarge(size.size)}. The find bar (⌘F) in its window finds text in it.`);
    const lines: FileResult["lines"] = [];
    const run = runSearch([{ entry: { relPath: address.relPath }, path: r.path }], r.query, r.options, { maxLines: FIND_MAX_LINES, names: false }, (results) => {
      for (const f of results) lines.push(...f.lines);
    });
    const { skipped, truncated } = await run.done;
    if (skipped.length) throw new UserError("not_found", `Can't read ${r.path}: it is missing, not a file, or larger than ${MAX_READ_TEXT}.`);
    const count = lines.reduce((n, l) => n + l.count, 0);
    const shown = r.show ? ((await c.ask(project, { ask: "find.show", file: address, query: r.query, options: r.options })) as PageFind) : null;
    return { path: r.path, count, truncated, lines, shown };
  },
};

/** --folder: as inFolder, and a name that is no project folder's but names
 *  folders inside them gets those folders' paths to choose from. */
function byFolderName<F extends Listed>(c: CommandContext, project: Project, files: F[], key: string): F[] {
  try {
    return inFolder(c, project, files, key);
  } catch (err) {
    if (!(err instanceof UserError) || key.includes("/")) throw err;
    const wanted = key.toLowerCase();
    const paths = new Set<string>();
    for (const { entry } of files) {
      const root = project.folders.find((f) => f.id === entry.folderId);
      const parts = entry.relPath.split("/").slice(0, -1);
      parts.forEach((name, i) => name.toLowerCase() === wanted && root && paths.add(join(root.path, ...parts.slice(0, i + 1))));
    }
    const list = [...paths].sort();
    if (list.length > 1) throw new UserError("invalid", `"${key}" matches ${list.length} folders in project "${project.name}". Give the path of one with --folder:\n${list.map((p) => `  ${p}`).join("\n")}`);
    if (list.length === 1) throw new UserError("not_found", `${err.message}\nOne folder inside it is called "${key}": --folder ${list[0]}`);
    throw err;
  }
}

/** `search --all` counts at most this many hits to tell how many there are. */
const COUNT_MAX = 100_000;

/** One project's hits of `search --all`: how many it has and how many show. */
export interface ProjectHits {
  project: string;
  projectId: string;
  hits: number;
  shown: number;
  files: number;
}

/**
 * `filemark search --all`: every project, one limit for all of them, shared
 * fairly between the projects and then between each project's files, so a
 * project with hits never looks empty. Says how many hits each project has.
 */
async function searchAll(r: Extract<FindRequest, { cmd: "search" }>, c: CommandContext) {
  if (r.folder !== undefined) throw new UserError("invalid", "--folder is for one project. Leave it out with --all, or use --exclude.");
  if (r.show) throw new UserError("invalid", "--show is for one project. Leave it out with --all; the search panel has All projects.");
  const filter = makeFilter([], r.exclude ?? [], r.types ?? []);
  const parts = await everyProject(c, (project, files) => filtered(c, project, files, filter));
  const files = parts.flatMap(({ files }, part) => files.map((f) => ({ ...f, part })));
  // Every hit of each file, in order: its name first, then its lines.
  const byFile = new Map<number, SearchHit[]>();
  const run = runSearch(files, r.query, r.options ?? PLAIN, { maxLines: COUNT_MAX, names: true }, (results) => {
    for (const res of results) {
      const { path, entry, part } = files[res.index]!;
      const { project } = parts[part]!;
      const tag = { project: project.name, projectId: project.id };
      const hits: SearchHit[] = res.name ? [{ ...tag, path, line: null, column: null, text: entry.relPath }] : [];
      for (const l of res.lines) hits.push({ ...tag, path, line: l.line, column: l.column, text: l.text.trim() });
      byFile.set(res.index, hits);
    }
  });
  const end = await run.done;
  const fileLists = parts.map((_, part) => [...byFile.keys()].filter((i) => files[i]!.part === part).sort((a, b) => a - b));
  const counts = fileLists.map((list) => list.reduce((n, i) => n + byFile.get(i)!.length, 0));
  const perProject = fairShare(counts, r.limit);
  const hits: SearchHit[] = [];
  const byProject: ProjectHits[] = [];
  parts.forEach(({ project }, part) => {
    const list = fileLists[part]!;
    if (!list.length) return;
    const perFile = fairShare(list.map((i) => byFile.get(i)!.length), perProject[part]!);
    list.forEach((i, k) => hits.push(...byFile.get(i)!.slice(0, perFile[k])));
    byProject.push({ project: project.name, projectId: project.id, hits: counts[part]!, shown: perProject[part]!, files: list.length });
  });
  const total = counts.reduce((a, b) => a + b, 0);
  const exact = !end.truncated;
  const truncated = hits.length < total || !exact;
  return {
    hits,
    truncated,
    skipped: end.skipped.map((i) => files[i]!.path),
    projects: parts.length,
    missing: missingOf(parts),
    total,
    totalExact: exact,
    byProject,
    // The option that shows every hit, or null when all show already.
    more: !truncated ? null : exact ? `--limit ${total}` : "--project NAME, --type or --exclude",
  };
}

/** What find in page found, as the window tells it. */
export interface PageFind {
  count: number;
  /** 1 is the first; 0 when there is none. */
  current: number;
  view: "rendered" | "raw" | "github";
  error: string | null;
}

const panelFilter = (search: SearchQuery): FileFilter => makeFilter(words(search.include), words(search.exclude));

/** --folder as the search panel's folder scope: by id, named as the sidebar
 *  names it, then the directories inside it. */
function panelFolder(c: CommandContext, project: Project, key: string): SearchFolder {
  const { folder, dir } = folderScope(c, project, key);
  return { folderId: folder.id, dir, name: [sidebarNames(c, project)[folder.id] ?? folder.label, dir].filter(Boolean).join("/") };
}

/** The panel's folder scope, when the folder still exists: still in the
 *  project and on disk. Null when it was removed, renamed or deleted. */
function liveFolder(project: Project, folder: SearchFolder): { inside: (f: { entry: FileAddress }) => boolean } | null {
  const root = project.folders.find((f) => f.id === folder.folderId);
  if (!root || !isFolder(folder.dir ? join(root.path, ...folder.dir.split("/")) : root.path)) return null;
  const under = folder.dir ? `${folder.dir}/` : "";
  return { inside: (f) => f.entry.folderId === folder.folderId && f.entry.relPath.startsWith(under) };
}

/** Searches of each window's search panel that still run. */
const running = new WeakMap<AppWindow, Map<number, SearchRun>>();

/** The All projects search each window shows, to follow changes on disk in
 *  the other open projects. Closed projects have no watcher: a new search
 *  reads them fresh. */
const shownAll = new Map<AppWindow, { project: Project; id: number; search: SearchQuery }>();
const following = new WeakSet<object>();

function followOtherProjects(c: CommandContext): void {
  if (following.has(c.windows)) return;
  following.add(c.windows);
  c.windows.fileListeners.add((projectId, changes) => {
    for (const [win, shown] of shownAll) {
      if (win.browser.isDestroyed()) shownAll.delete(win);
      // The window's own project goes through its own files-changed.
      else if (shown.project.id !== projectId) void searchChanged(c, win, shown, projectId, changes);
    }
  });
}

/** Searches the changed files of another project again and sends the new
 *  results with the old ones to drop, in one batch. */
async function searchChanged(c: CommandContext, win: AppWindow, shown: { id: number; search: SearchQuery }, projectId: string, changes: FileChange[]): Promise<void> {
  const project = c.state.projects.find((p) => p.id === projectId);
  if (!project) return;
  const dropped = changes.map(({ folderId, relPath }) => ({ folderId, relPath }));
  const listed: Listed[] = [];
  for (const change of changes) {
    if (change.type === "removed") continue;
    const path = c.pathOf(project, change);
    if (path) listed.push({ entry: { folderId: change.folderId, relPath: change.relPath } as FileEntry, path });
  }
  const files = filtered(c, project, listed, panelFilter(shown.search));
  const names = sidebarNames(c, project);
  const several = project.folders.length > 1;
  const found: FileResult[] = [];
  if (files.length) {
    const run = runSearch(files, shown.search.query, shown.search.options, { maxLines: PANEL_MAX_LINES, names: false }, (results) => {
      for (const r of results) {
        const { folderId, relPath } = files[r.index]!.entry;
        found.push({ file: { folderId, relPath }, path: several ? `${names[folderId] ?? ""}/${relPath}` : relPath, lines: r.lines, project: { id: project.id, name: project.name, here: false } });
      }
    });
    try {
      if ((await run.done).cancelled) return;
    } catch {
      return;
    }
  }
  // A newer search took its place meanwhile: the panel would drop this anyway.
  if (shownAll.get(win)?.id !== shown.id) return;
  win.send({ type: "search-results", batch: { id: shown.id, files: found, replaced: [], searched: 0, total: 0, done: false, truncated: false, skipped: 0, live: { project: project.id, dropped } } });
}

/** The search panel's calls. Results go to the window as `search-results`. */
export async function searchCall(c: CommandContext, win: AppWindow, project: Project, call: SearchCall): Promise<void> {
  const runs = running.get(win) ?? new Map<number, SearchRun>();
  running.set(win, runs);
  if (call.cmd === "stop") {
    runs.get(call.id)?.cancel();
    return;
  }
  if (call.cmd === "open") return openResult(c, call);
  const { id, search, only } = call;
  // A new search replaces the one before; searching changed files again does not.
  if (!only) for (const run of runs.values()) run.cancel();
  const send = (batch: Omit<SearchBatch, "id">): void => win.send({ type: "search-results", batch: { id, ...batch } });
  const replaced: FileAddress[] = only ?? [];
  const all = search.scope === "all";
  // One folder: exactly that one, by id; include and exclude apply inside it.
  const folderOnly = search.scope === "folder" && search.folder ? liveFolder(project, search.folder) : undefined;
  if (folderOnly === null) {
    if (!only) shownAll.delete(win);
    send({ files: [], replaced, searched: 0, total: 0, done: true, truncated: false, skipped: 0, folderGone: true });
    return;
  }
  const keep = (p: Project, list: Listed[]): Listed[] => filtered(c, p, folderOnly ? list.filter(folderOnly.inside) : list, panelFilter(search));
  if (!only) {
    if (all) {
      followOtherProjects(c);
      shownAll.set(win, { project, id, search });
    } else shownAll.delete(win);
  }
  // Files that changed on disk are always this window's own.
  const parts: ProjectPart[] =
    all && !only
      ? await everyProject(c, keep, project, "as-listed")
      : [{ project, files: keep(project, await c.files(project, "as-listed")).filter((f) => !only || only.some((a) => a.folderId === f.entry.folderId && a.relPath === f.entry.relPath)), missing: [] }];
  const shown = parts.map((part) => ({
    names: sidebarNames(c, part.project),
    several: part.project.folders.length > 1,
    tag: all ? { id: part.project.id, name: part.project.name, here: part.project.id === project.id } : undefined,
  }));
  const files = parts.flatMap((part, i) => part.files.map((f) => ({ ...f, part: i })));
  const total = files.length;
  const missing = all && !only ? missingOf(parts) : undefined;
  let first = true;
  // Each project has its own share of the limit, so one with many results
  // can't leave the others looking empty.
  const share = Math.max(PANEL_MIN_SHARE, Math.ceil(PANEL_MAX_LINES / parts.length));
  const limits = all && !only ? { maxLines: share * parts.length, names: false, groups: { of: files.map((f) => f.part), max: share } } : { maxLines: PANEL_MAX_LINES, names: false };
  const run = runSearch(files, search.query, search.options, limits, (results, searched) => {
    send({
      files: results.map((r) => {
        const { entry, part } = files[r.index]!;
        const { folderId, relPath } = entry;
        const { names, several, tag } = shown[part]!;
        return { file: { folderId, relPath }, path: several ? `${names[folderId] ?? ""}/${relPath}` : relPath, lines: r.lines, ...(tag && { project: tag }) };
      }),
      replaced: first ? replaced : [],
      searched,
      total,
      done: false,
      truncated: false,
      skipped: 0,
    });
    first = false;
  });
  runs.set(id, run);
  try {
    const end = await run.done;
    const full = all && !only ? end.full.map((part) => parts[part]!.project.id) : [];
    if (!end.cancelled) send({ files: [], replaced: first ? replaced : [], searched: end.searched, total, done: true, truncated: end.truncated, skipped: end.skipped.length, ...(missing && { missing }), ...(full.length && { full }) });
  } catch (err) {
    send({ files: [], replaced: [], searched: 0, total, done: true, truncated: false, skipped: 0, error: err instanceof Error ? err.message : String(err) });
  } finally {
    runs.delete(id);
  }
}

/** A result from another project: its own window opens the file at the line,
 *  the way `filemark open` does, then marks the match there. */
async function openResult(c: CommandContext, call: Extract<SearchCall, { cmd: "open" }>): Promise<void> {
  const project = c.state.projects.find((p) => p.id === call.project);
  if (!project) throw new UserError("not_found", "That project is no longer in Filemark.");
  const path = c.pathOf(project, call.file);
  if (!path || !statSync(path, { throwIfNoEntry: false })?.isFile()) throw new UserError("not_found", `File not found: ${path ?? call.file.relPath}`);
  const win = c.windows.openProject(project, { raise: true });
  win.send({ type: "open-file", file: call.file, target: { line: call.line } });
  await c.ask(project, { ask: "search.mark", file: call.file, query: call.query, options: call.options, ...(call.at && { at: call.at }) });
}

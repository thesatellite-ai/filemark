import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress, type FileChange } from "../../../shared/contract";
import type { FileResult, SearchBatch, SearchFolder, SearchQuery, SearchScope } from "../../../shared/requests/find";
import { PLAIN, type MatchOptions } from "../../../shared/textMatch";
import { bridge } from "../bridge";
import { useWindow } from "../windowState";
import { findOnPage, viewerRoot } from "./findInPage";

/** Waits this long after the last key press before it searches. */
const TYPING_MS = 120;
/** How long "go to line" may take to show the line. */
const LINE_WAIT_MS = 2500;
/** Without a marked line by then, the page is likely not one that marks lines. */
const ORDINAL_AFTER_MS = 200;
/** Where this viewer's choice of "This project / All projects" is kept. */
const SCOPE_KEY = "fv-search-scope";
/** Where each project keeps the folder its search panel is limited to. */
const folderKey = (projectId: string): string => `fv-search-folder:${projectId}`;

function savedScope(): "project" | "all" {
  try {
    return window.localStorage.getItem(SCOPE_KEY) === "all" ? "all" : "project";
  } catch {
    return "project";
  }
}

function savedFolder(projectId: string): SearchFolder | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(folderKey(projectId)) ?? "null") as Partial<SearchFolder> | null;
    return saved && typeof saved.folderId === "string" && typeof saved.dir === "string" ? { folderId: saved.folderId, dir: saved.dir, name: String(saved.name ?? saved.dir) } : null;
  } catch {
    return null;
  }
}

/** Keeps the choice: the folder for this project, the rest for every window. */
function saveScope(scope: SearchScope, folder: SearchFolder | null): void {
  const projectId = useWindow.getState().project?.id;
  try {
    if (scope !== "folder") window.localStorage.setItem(SCOPE_KEY, scope);
    if (projectId && scope === "folder" && folder) window.localStorage.setItem(folderKey(projectId), JSON.stringify(folder));
    else if (projectId) window.localStorage.removeItem(folderKey(projectId));
  } catch {
    /* kept for this window only */
  }
}

/** The panel's name for a folder of this project: its sidebar name, then the
 *  directories inside it, "docs/plans". */
export function folderName(folderId: string, dir: string): string {
  const folder = useLibrary.getState().folders[folderId];
  return [folder ? folder.label || folder.name : "", dir].filter(Boolean).join("/");
}

/** The key of a result in the panel: its file, and its project when that is
 *  another one (two projects can share a folder). */
export const resultKey = (r: Pick<FileResult, "file" | "project">): string => (r.project && !r.project.here ? `${r.project.id}/${fileId(r.file)}` : fileId(r.file));

export interface PanelState {
  open: boolean;
  query: string;
  options: MatchOptions;
  include: string;
  exclude: string;
  /** This project, every project, or one folder. Remembered: the folder for
   *  each project. */
  scope: SearchScope;
  /** With scope "folder": which one. */
  folder: SearchFolder | null;
  /** The folder searched is no longer there: removed or renamed. */
  folderGone: boolean;
  /** The include and exclude fields are shown. */
  filters: boolean;
  /** The results, by file id, in the order they came. */
  results: Map<string, FileResult>;
  /** The query they are for. */
  searched: SearchQuery | null;
  running: boolean;
  progress: { searched: number; total: number };
  truncated: boolean;
  skipped: number;
  /** Searching every project: folders that are gone, so not searched. */
  missing: { project: string; path: string }[];
  /** Searching every project: those with more results than are shown. */
  full: Set<string>;
  error: string | null;
  collapsed: Set<string>;
  /** The result line last gone to: file id and index in its lines. */
  selected: { file: string; line: number } | null;
  /** Put the cursor in the field. */
  wantFocus: boolean;
}

export const useSearchPanel = create<PanelState>(() => ({
  open: false,
  query: "",
  options: PLAIN,
  include: "",
  exclude: "",
  scope: savedScope(),
  folder: null,
  folderGone: false,
  filters: false,
  results: new Map(),
  searched: null,
  running: false,
  progress: { searched: 0, total: 0 },
  truncated: false,
  skipped: 0,
  missing: [],
  full: new Set(),
  error: null,
  collapsed: new Set(),
  selected: null,
  wantFocus: false,
}));

const panel = useSearchPanel.getState;

let nextId = 1;
/** The full search shown now. */
let mainId = 0;
/** Searches of changed files that still run, with the files they replace. */
const refreshes = new Map<number, Set<string>>();
let typingTimer = 0;

export function openPanel(): void {
  const selected = window.getSelection()?.toString() ?? "";
  const fromPage = selected && !selected.includes("\n") && viewerRoot()?.contains(window.getSelection()!.anchorNode);
  useSearchPanel.setState({ open: true, wantFocus: true });
  if (fromPage && selected !== panel().query) {
    useSearchPanel.setState({ query: selected });
    void start();
  }
}

/** Limits the panel to one folder of this project ("" for a project folder
 *  itself) and opens it with the cursor in the field. The text stays. */
export function openFolderSearch(folderId: string, dir: string): void {
  const folder = { folderId, dir, name: folderName(folderId, dir) };
  saveScope("folder", folder);
  useSearchPanel.setState({ open: true, wantFocus: true, scope: "folder", folder, folderGone: false });
  void start();
}

/** Back to the whole project, from a folder. */
export function searchWholeProject(): void {
  edit({ scope: "project" });
  useSearchPanel.setState({ wantFocus: true });
}

// Each project remembers its folder; the window learns its project at start.
let restoredFor: string | null = null;
function restoreFolder(): void {
  const id = useWindow.getState().project?.id ?? null;
  if (id === restoredFor) return;
  restoredFor = id;
  const folder = id ? savedFolder(id) : null;
  if (folder) useSearchPanel.setState({ scope: "folder", folder });
  else if (panel().scope === "folder") useSearchPanel.setState({ scope: savedScope(), folder: null });
}
restoreFolder();
useWindow.subscribe(restoreFolder);

export function closePanel(): void {
  useSearchPanel.setState({ open: false });
}

/** Changes one of the fields and searches again shortly. */
export function edit(change: Partial<Pick<PanelState, "query" | "options" | "include" | "exclude" | "scope">>): void {
  if (change.scope) {
    // Leaving a folder forgets it; picking one goes through openFolderSearch.
    const folder = change.scope === "folder" ? panel().folder : null;
    saveScope(change.scope, folder);
    useSearchPanel.setState({ folder, folderGone: false });
  }
  useSearchPanel.setState(change);
  window.clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => void start(), TYPING_MS);
}

const current = (): SearchQuery => {
  const { query, options, include, exclude, scope, folder } = panel();
  return scope === "folder" && folder ? { query, options, include, exclude, scope, folder } : { query, options, include, exclude, scope: scope === "folder" ? "project" : scope };
};

/** Runs the search in the fields, replacing the results. */
export async function start(given: SearchQuery = current()): Promise<void> {
  // A search from the command line names no scope: it is this project's.
  const search: SearchQuery = { ...given, scope: given.scope ?? "project" };
  window.clearTimeout(typingTimer);
  if (mainId) void bridge.search({ cmd: "stop", id: mainId });
  refreshes.clear();
  // A scope given from outside (the command line) is kept, as a click on it would.
  if (given.scope && (given.scope !== panel().scope || given.folder !== panel().folder)) saveScope(given.scope, given.folder ?? null);
  const folder = search.scope === "folder" ? (search.folder ?? null) : null;
  useSearchPanel.setState({ ...search, scope: search.scope!, folder, folderGone: false, results: new Map(), selected: null, collapsed: new Set(), truncated: false, skipped: 0, missing: [], full: new Set(), error: null });
  if (!search.query.trim()) {
    mainId = 0;
    useSearchPanel.setState({ searched: null, running: false, progress: { searched: 0, total: 0 } });
    return;
  }
  mainId = nextId++;
  useSearchPanel.setState({ searched: search, running: true, progress: { searched: 0, total: 0 } });
  try {
    await bridge.search({ cmd: "start", id: mainId, search });
  } catch (err) {
    useSearchPanel.setState({ running: false, error: err instanceof Error ? err.message : String(err) });
  }
}

export function stop(): void {
  if (mainId) void bridge.search({ cmd: "stop", id: mainId });
  useSearchPanel.setState({ running: false });
}

/** A part of the results arrived from the main process. */
export function searchResults(batch: SearchBatch): void {
  if (batch.live) {
    if (batch.id !== mainId) return;
    // Changes on disk in another open project: only these files change.
    const results = new Map(panel().results);
    for (const file of batch.live.dropped) results.delete(resultKey({ file, project: { id: batch.live.project, name: "", here: false } }));
    for (const file of batch.files) results.set(resultKey(file), file);
    return useSearchPanel.setState({ results });
  }
  const stale = refreshes.get(batch.id);
  if (batch.id !== mainId && !stale) return;
  if (batch.folderGone) useSearchPanel.setState({ folderGone: true });
  else if (batch.done && panel().folderGone && panel().searched?.scope === "folder") {
    // The folder is back: search it again in full, and the gone message goes.
    useSearchPanel.setState({ folderGone: false });
    if (batch.id !== mainId) return void start();
  }
  const results = new Map(panel().results);
  for (const file of batch.replaced) stale?.add(fileId(file));
  for (const file of batch.files) {
    const id = resultKey(file);
    stale?.delete(id);
    results.set(id, file);
  }
  if (batch.done && stale) {
    for (const id of stale) results.delete(id);
    refreshes.delete(batch.id);
  }
  if (batch.id !== mainId) return useSearchPanel.setState({ results });
  useSearchPanel.setState({
    results,
    progress: { searched: batch.searched, total: batch.total },
    ...(batch.done && { running: false, truncated: batch.truncated, skipped: batch.skipped, missing: batch.missing ?? [], full: new Set(batch.full ?? []), error: batch.error ?? null }),
  });
}

/** Files changed on disk: search them again, so the results follow. */
export function filesChanged(changes: FileChange[]): void {
  const { searched } = panel();
  if (!searched || !changes.length) return;
  const gone = changes.filter((c) => c.type === "removed");
  if (gone.length) {
    const results = new Map(panel().results);
    for (const c of gone) results.delete(fileId(c));
    useSearchPanel.setState({ results });
  }
  const only: FileAddress[] = changes.filter((c) => c.type !== "removed").map(({ folderId, relPath }) => ({ folderId, relPath }));
  // Limited to a folder, removed files too ask again: the folder itself may be gone.
  if (!only.length && searched.scope !== "folder") return;
  const id = nextId++;
  refreshes.set(id, new Set());
  void bridge.search({ cmd: "start", id, search: searched, only }).catch(() => refreshes.delete(id));
}

export function toggleCollapsed(id: string): void {
  const collapsed = new Set(panel().collapsed);
  if (!collapsed.delete(id)) collapsed.add(id);
  useSearchPanel.setState({ collapsed });
}

export function collapseAll(collapse: boolean): void {
  useSearchPanel.setState({ collapsed: collapse ? new Set(panel().results.keys()) : new Set() });
}

/** Opens the file at that result's line, marks the line, and finds the text
 *  in the page from there. Keeps the cursor where it is. A result from another
 *  project opens in that project's own window. */
export async function goTo(file: string, line: number): Promise<void> {
  const result = panel().results.get(file);
  const hit = result?.lines[line];
  const { searched } = panel();
  if (!result || !hit || !searched) return;
  useSearchPanel.setState({ selected: { file, line } });
  const { query, options } = searched;
  // When the page shows as many matches as the file has (a table, JSON, code,
  // the raw view), they are in the same order: go to the same one by number.
  const at = panel().truncated
    ? undefined
    : { total: result.lines.reduce((n, l) => n + l.count, 0), ordinal: result.lines.slice(0, line).reduce((n, l) => n + l.count, 0) };
  if (result.project && !result.project.here) {
    try {
      await bridge.search({ cmd: "open", project: result.project.id, file: result.file, line: hit.line, query, options, ...(at && { at }) });
    } catch (err) {
      useSearchPanel.setState({ error: err instanceof Error ? err.message : String(err) });
    }
    return;
  }
  await useLibrary.getState().openLocation(file, { line: hit.line });
  await markHit(file, query, options, at, () => panel().selected?.file === file && panel().selected?.line === line);
}

/**
 * Finds the text in the page of a file just opened at a line. With `at`, the
 * match by number when the page has as many as the file. Otherwise (rendered
 * markdown), the first match in the block the viewer marks for that line.
 * `still`: false once something else was chosen.
 */
export async function markHit(file: string, query: string, options: MatchOptions, at: { ordinal: number; total: number } | undefined, still: () => boolean = () => true): Promise<void> {
  const started = Date.now();
  let marked: Element | null = null;
  let triedAt = 0;
  while (still() && Date.now() - started < LINE_WAIT_MS) {
    await new Promise((r) => setTimeout(r, 50));
    marked = viewerRoot()?.querySelector(".fv-task-flash") ?? null;
    const now = Date.now();
    if (at && useLibrary.getState().activeFileId === file && (marked || (now - started > ORDINAL_AFTER_MS && now - triedAt > ORDINAL_AFTER_MS))) {
      triedAt = now;
      const { count } = await findOnPage(query, options, at.ordinal);
      if (count === at.total || !still()) return;
    }
    if (marked) break;
  }
  if (!still()) return;
  await findOnPage(query, options, marked ?? undefined);
}

/** Every result line in order, as [file id, index]. */
function allLines(): [string, number][] {
  const out: [string, number][] = [];
  for (const [id, r] of panel().results) r.lines.forEach((_, i) => out.push([id, i]));
  return out;
}

/** F4 and ⇧F4: the next or previous result, opening it. */
export function stepResult(by: 1 | -1): void {
  const lines = allLines();
  if (!lines.length) return;
  const { selected } = panel();
  const at = selected ? lines.findIndex(([f, l]) => f === selected.file && l === selected.line) : -1;
  const next = at < 0 ? (by === 1 ? 0 : lines.length - 1) : (at + by + lines.length) % lines.length;
  const [file, line] = lines[next]!;
  if (panel().collapsed.has(file)) toggleCollapsed(file);
  void goTo(file, line);
}

export const hasResults = (): boolean => panel().results.size > 0;

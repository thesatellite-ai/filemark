import type { StorageAdapter } from "@filemark/core";
import { fileExt } from "@/app/fs";
import { isSupported } from "@/app/registry";
import { settle } from "@/app/renderGuard";
import { sessionHandles } from "@/app/sessionHandles";
import { isFormatEnabled, useSettings } from "@/app/settings";
import { KEYS, useLibrary, viewOfFile, type LibraryFile, type LibraryFolder } from "@/app/store";
import { arm } from "@/app/renderGuard";
import { holds } from "../../shared/onlyFiles";
import { fileId, type FileAddress, type FileChange, type FileEntry, type FolderSnapshot, type ProjectSession } from "../../shared/contract";
import { tidyTabs, type Tabs } from "../../shared/tabOps";
import { LABELS_KEY, MARKS_KEY } from "../../shared/shelfKeys";
import { moveId, rekey, type AddressMove } from "../../shared/rekey";
import { appTabAddress, appViewOfId, isAppTabId } from "../../shared/pages";
import { isSettingsFile, SETTINGS_FILE_ADDRESS } from "../../shared/settingsAddress";
import { bridge } from "./bridge";
import { quietly } from "./closedTabs";
import { useGroups } from "./groupState";
import { dirHandle, FolderFileHandles } from "./handles";
import { keepOtherTabs, otherTabIds, otherTabs, splitToSave, takeSplit } from "./split";

/**
 * Keeps the shell's library equal to the project's folders on disk.
 *
 * The files and folders always come from the main process. Only what the user
 * added to them is stored: stars and tags ("marks") and folder names.
 */

type Mark = Pick<LibraryFile, "starred" | "tags">;

const SCROLL_SAVE_MS = 400;

const snapshots = new Map<string, FolderSnapshot>();
let marks: Record<string, Mark> = {};
let labels: Record<string, string> = {};
let saved: Pick<ProjectSession, "tabs" | "active"> = { tabs: [], active: null };
let scroll: Record<string, number> = {};

/**
 * Open files whose removal Filemark made itself a moment ago, with when the
 * watcher said so. Until `files-edited` tells where they went (or the wait
 * ends) their tabs stay as they were, so a rename never shows "file is gone"
 * for a moment, whichever news comes first.
 */
const leaving = new Map<string, number>();
/** Ids `files-edited` already reported as trashed: their removal is final. */
const trashed = new Map<string, number>();
const LEAVING_MS = 2000;

const fresh = (at: number | undefined): boolean => at !== undefined && Date.now() - at < LEAVING_MS;
const isLeaving = (id: string): boolean => fresh(leaving.get(id));
function wasTrashed(id: string): boolean {
  for (const [gone, at] of trashed) if (fresh(at) && (id === gone || id.startsWith(`${gone}/`))) return true;
  return false;
}

export { fileId };

export function addressOf(file: LibraryFile): FileAddress {
  return { folderId: file.folderId ?? "", relPath: file.path };
}

/** The address of an open tab: a file, a page such as Settings, a compare tab, or settings.jsonc. */
export function addressOfId(id: string): FileAddress | null {
  if (appViewOfId(id)) return appTabAddress(id);
  if (id === fileId(SETTINGS_FILE_ADDRESS)) return SETTINGS_FILE_ADDRESS;
  const file = useLibrary.getState().files[id];
  return file ? addressOf(file) : null;
}

/** A tab that can show: a file the library has, or one of the app's own tabs. */
const isTab = (files: Record<string, LibraryFile>, id: string): boolean => files[id] !== undefined || isAppTabId(id);

/** Every file the folders hold right now. */
export function* filesOnDisk(): Iterable<FileEntry> {
  for (const { files } of snapshots.values()) yield* files;
}

/** Folders with nothing shown in them, per project folder: the sidebar still shows them. */
export function emptyFoldersNow(): Record<string, readonly string[]> {
  const out: Record<string, readonly string[]> = {};
  for (const [id, { emptyFolders }] of snapshots) if (emptyFolders?.length) out[id] = emptyFolders;
  return out;
}

function takeSnapshots(list: FolderSnapshot[]): void {
  for (const snapshot of list) {
    const { id, label } = snapshot.folder;
    snapshots.set(id, snapshot);
    if (!sessionHandles.has(id)) {
      sessionHandles.register(id, dirHandle(id, label), new FolderFileHandles(id));
    }
  }
}

function buildFolders(): Record<string, LibraryFolder> {
  const out: Record<string, LibraryFolder> = {};
  for (const { folder, missing } of snapshots.values()) {
    out[folder.id] = {
      id: folder.id,
      name: folder.label,
      ...(labels[folder.id] && { label: labels[folder.id] }),
      handleId: folder.id,
      addedAt: 0,
      rootPath: folder.path,
      ...(missing && { missing }),
    };
  }
  return out;
}

/** `open` files stay in the library when they are gone from disk, so their
 *  tabs can say so and recover. */
function buildFiles(prev: Record<string, LibraryFile>, open: FileAddress[]): Record<string, LibraryFile> {
  const { settings } = useSettings.getState();
  // The other pane's tabs are open too: kept, missing or not, like these.
  open = [...open, ...otherTabs()];
  const openIds = new Set(open.map(fileId));
  const out: Record<string, LibraryFile> = {};
  for (const { files } of snapshots.values()) {
    for (const entry of files) {
      const id = fileId(entry);
      const ext = fileExt(entry.name);
      // Main sends other files only while "show all files" is on; they open as text.
      if (isSupported(ext) && !isFormatEnabled(settings, ext) && !openIds.has(id)) continue;
      const old = prev[id];
      out[id] =
        old && !old.missing && old.size === entry.size
          ? old
          : { ...marks[id], ...old, ...newFile(entry, entry.size), missing: undefined };
    }
  }
  for (const address of open) {
    const id = fileId(address);
    // settings.jsonc is in no folder of the project, so no snapshot has it.
    if (isSettingsFile(address)) {
      out[id] ??= prev[id] ?? newFile(address, 0);
      continue;
    }
    const folder = snapshots.get(address.folderId)?.folder;
    // A file taken out of the project is no file that is gone: its tab closes.
    if (out[id] || !folder || !(holds(folder, address.relPath) || isLeaving(id))) continue;
    const held = prev[id];
    out[id] = held && isLeaving(id) ? held : { ...marks[id], ...(held ?? newFile(address, 0)), missing: true };
  }
  return out;
}

function newFile({ folderId, relPath }: FileAddress, size: number): LibraryFile {
  const name = relPath.slice(relPath.lastIndexOf("/") + 1);
  return { id: fileId({ folderId, relPath }), name, ext: fileExt(name), path: relPath, folderId, size };
}

/**
 * A file gone from disk, known to the window again so a tab can show it (its
 * unsaved text, say). It stays while it is a tab, like any open file that went.
 * False when its folder is not in the project.
 */
export function knowGoneFile(address: FileAddress): boolean {
  const id = fileId(address);
  if (useLibrary.getState().files[id]) return true;
  if (!snapshots.has(address.folderId)) return false;
  useLibrary.setState((s) => ({ files: { ...s.files, [id]: { ...marks[id], ...newFile(address, 0), missing: true } } }));
  return true;
}

/** Loads the session the store will hydrate from. */
export async function prepareLibrary(folders: FolderSnapshot[], session: ProjectSession): Promise<void> {
  takeSnapshots(folders);
  saved = session;
  scroll = { ...session.scroll };
  takeSplit(session);
  useGroups.setState({ groups: session.groups, current: session.group, ...marksOf(session) });
  const [m, l] = await Promise.all([
    bridge.storageGet("project", MARKS_KEY),
    bridge.storageGet("project", LABELS_KEY),
  ]);
  marks = (m as typeof marks | null) ?? {};
  labels = (l as typeof labels | null) ?? {};
}

/** Per-project storage for the shell. The library keys are answered from the
 *  folders on disk and the saved session instead of a stored copy. */
export const projectStorage: StorageAdapter = {
  async get<T>(key: string): Promise<T | null> {
    const own: Record<string, () => unknown> = {
      [KEYS.files]: () => buildFiles({}, saved.tabs),
      [KEYS.folders]: buildFolders,
      [KEYS.tabs]: () => saved.tabs.map(fileId),
      [KEYS.active]: () => saved.active && fileId(saved.active),
    };
    return (own[key] ? own[key]() : await bridge.storageGet("project", key)) as T | null;
  },
  async set(key, value) {
    if (key === KEYS.tabs || key === KEYS.active) return; // saved with the session
    if (key === KEYS.files) return saveMarks(value as Record<string, LibraryFile>);
    if (key === KEYS.folders) return saveLabels(value as Record<string, LibraryFolder>);
    await bridge.storageSet("project", key, value);
  },
  delete: (key) => bridge.storageDelete("project", key),
};

async function saveMarks(files: Record<string, LibraryFile>): Promise<void> {
  // Files that are out of reach right now keep their marks.
  const next = { ...marks };
  for (const { id, starred, tags } of Object.values(files)) {
    if (starred || tags?.length) next[id] = { ...(starred && { starred }), ...(tags?.length && { tags }) };
    else delete next[id];
  }
  if (JSON.stringify(next) === JSON.stringify(marks)) return;
  marks = next;
  await bridge.storageSet("project", MARKS_KEY, next);
}

async function saveLabels(folders: Record<string, LibraryFolder>): Promise<void> {
  labels = Object.fromEntries(Object.values(folders).flatMap((f) => (f.label ? [[f.id, f.label]] : [])));
  await bridge.storageSet("project", LABELS_KEY, labels);
}

/**
 * Where a file of an open tab is now: on disk ("here"), deleted ("gone"), in a
 * folder that can't be reached or is not in the project ("unreachable"), or
 * still on its way under a new name that Filemark gave it ("moving").
 */
export function diskStateOf(id: string): "here" | "gone" | "unreachable" | "moving" {
  if (isLeaving(id)) return "moving";
  const { folderId, relPath } = addressOfMoved(id);
  const snapshot = snapshots.get(folderId);
  if (!snapshot || snapshot.missing) return "unreachable";
  return snapshot.files.some((f) => f.relPath === relPath) ? "here" : "gone";
}

/** Brings the store in line with the folders. `all` means the list is the whole
 *  project, so folders that are not in it were removed. */
export function applySnapshots(list: FolderSnapshot[], opts: { all: boolean; changes?: FileChange[] }): void {
  if (opts.all) {
    const keep = new Set(list.map((s) => s.folder.id));
    for (const id of [...snapshots.keys()]) {
      if (keep.has(id)) continue;
      snapshots.delete(id);
      sessionHandles.unregister(id);
    }
  }
  takeSnapshots(list);
  holdLeaving(opts.changes ?? []);

  const state = useLibrary.getState();
  const open = state.openTabs.flatMap((id) => (state.files[id] ? [addressOf(state.files[id])] : []));
  const files = buildFiles(state.files, open);
  const openTabs = state.openTabs.filter((id) => isTab(files, id));
  const fileRevs = { ...state.fileRevs };
  for (const change of opts.changes ?? []) {
    const id = fileId(change);
    // The kept text is old now. Search reads the file again without it.
    if (files[id]?.content !== undefined) files[id] = { ...files[id], content: undefined };
    // A file Filemark moved is the same text under another name: nothing to read again.
    if (change.own && change.type !== "changed") continue;
    if (openTabs.includes(id) || otherTabIds().includes(id)) fileRevs[id] = (fileRevs[id] ?? 0) + 1;
  }
  const active = state.activeFileId;
  const closed = active !== null && !isTab(files, active);
  useLibrary.setState({
    folders: buildFolders(),
    files,
    fileRevs,
    openTabs,
    activeFileId: closed ? (openTabs[state.openTabs.indexOf(active)] ?? openTabs.at(-1) ?? null) : active,
  });
  keepOtherTabs(files);
  collapseNewFolders(files);
}

/** Notes removals Filemark made; once the wait ends the list is applied again,
 *  so a file nobody said moved shows as gone after all. */
function holdLeaving(changes: readonly FileChange[]): void {
  for (const [id, at] of leaving) if (!fresh(at)) leaving.delete(id);
  for (const [id, at] of trashed) if (!fresh(at)) trashed.delete(id);
  const held = changes.filter((ch) => ch.type === "removed" && ch.own && !wasTrashed(fileId(ch)));
  if (held.length === 0) return;
  for (const change of held) leaving.set(fileId(change), Date.now());
  window.setTimeout(() => applySnapshots([], { all: false }), LEAVING_MS + 50);
}

/** Splits an id into its address; folder ids hold no ":". */
function addressOfMoved(id: string): FileAddress {
  const at = id.indexOf(":");
  return { folderId: id.slice(0, at), relPath: id.slice(at + 1) };
}
const nameOf = (relPath: string): string => relPath.slice(relPath.lastIndexOf("/") + 1);

/** The folders' lists as they are after the moves, before the watcher says so. */
function moveSnapshots(moves: AddressMove[]): void {
  const arriving = new Map<string, FileEntry[]>();
  for (const [folderId, snapshot] of snapshots) {
    const files: FileEntry[] = [];
    for (const entry of snapshot.files) {
      const next = moveId(fileId(entry), moves);
      if (next === fileId(entry)) {
        files.push(entry);
        continue;
      }
      const address = addressOfMoved(next);
      arriving.set(address.folderId, [...(arriving.get(address.folderId) ?? []), { ...entry, ...address, name: nameOf(address.relPath) }]);
    }
    const emptyFolders = snapshot.emptyFolders?.flatMap((relPath) => {
      const next = addressOfMoved(moveId(`${folderId}:${relPath}`, moves));
      return next.folderId === folderId ? [next.relPath] : [];
    });
    snapshots.set(folderId, { ...snapshot, files, ...(emptyFolders && { emptyFolders }) });
  }
  for (const [folderId, list] of arriving) {
    const snapshot = snapshots.get(folderId);
    if (!snapshot) continue;
    const ids = new Set(list.map(fileId));
    snapshots.set(folderId, { ...snapshot, files: [...snapshot.files.filter((f) => !ids.has(fileId(f))), ...list] });
  }
}

/** The library's files under their new ids; what moved wins over an entry the
 *  watcher already added under the new name, but takes its size. */
function moveFiles(prev: Record<string, LibraryFile>, moves: AddressMove[]): Record<string, LibraryFile> {
  const out: Record<string, LibraryFile> = {};
  const moved: [string, LibraryFile][] = [];
  for (const [id, file] of Object.entries(prev)) {
    const next = moveId(id, moves);
    if (next === id) out[id] = file;
    else moved.push([next, file]);
  }
  for (const [id, file] of moved) {
    const { folderId, relPath } = addressOfMoved(id);
    const name = nameOf(relPath);
    out[id] = { ...file, ...(out[id] && { size: out[id].size }), id, folderId, path: relPath, name, ext: fileExt(name), missing: undefined };
  }
  return out;
}

/**
 * Filemark renamed or moved files or folders: the folders' lists, stars,
 * scroll, the session and the shown tabs take the new addresses in one step.
 * `others` moves the rest of the window first (the other pane, history, the
 * editor), so nothing that watches the tabs sees an old id leave.
 */
export function followMoves(moves: AddressMove[], others: () => void): void {
  for (const id of [...leaving.keys()]) if (moveId(id, moves) !== id) leaving.delete(id);
  moveSnapshots(moves);
  marks = rekey(marks, moves);
  scroll = rekey(scroll, moves);
  saved = rekey(saved, moves);
  const state = useLibrary.getState();
  const ids = (list: readonly string[]): string[] => [...new Set(list.map((id) => moveId(id, moves)))];
  const one = (id: string | null): string | null => id && moveId(id, moves);
  const groups = useGroups.getState();
  showing = true;
  try {
    others();
    useGroups.setState({ groups: rekey(groups.groups, moves), pinned: ids(groups.pinned), preview: one(groups.preview) });
    quietly(() =>
      useLibrary.setState({
        files: moveFiles(state.files, moves),
        openTabs: ids(state.openTabs),
        activeFileId: one(state.activeFileId),
        recentIds: ids(state.recentIds),
        fileRevs: rekey(state.fileRevs, moves),
        scrollTarget: rekey(state.scrollTarget, moves),
        skippedFile: rekey(state.skippedFile, moves),
        liveSourceId: one(state.liveSourceId),
      }),
    );
  } finally {
    showing = false;
  }
  moveViews(moves);
  moveCollapsed(moves);
  tidyShownTabs();
  void saveSession();
}

/** A moved file keeps its view, and takes the place of one left under its new name. */
function moveViews(moves: AddressMove[]): void {
  const library = useLibrary.getState();
  const known = [...Object.keys(library.fileViews), ...moves.flatMap(({ from, folder }) => (folder ? [] : [fileId(from)]))];
  const moved = known.filter((id) => moveId(id, moves) !== id);
  // Old names first: one can be the new name of another file.
  library.setFileViews({
    ...Object.fromEntries(moved.map((id) => [id, "rendered" as const])),
    ...Object.fromEntries(moved.map((id) => [moveId(id, moves), viewOfFile(library, id)])),
  });
}

/** Open and closed folders in the sidebar are kept by path: a renamed folder keeps its state. */
function moveCollapsed(moves: AddressMove[]): void {
  const { sidebarTreeCollapsed, sidebarSections, setSidebarCollapseState } = useLibrary.getState();
  const next: Record<string, boolean> = { ...sidebarTreeCollapsed };
  let changed = false;
  // The moved folder's state wins over one the watcher's news already gave the new path.
  for (const [dir, shut] of Object.entries(sidebarTreeCollapsed)) {
    const move = moves.find((m) => m.folder && m.from.folderId === m.to.folderId && (dir === m.from.relPath || dir.startsWith(`${m.from.relPath}/`)));
    if (!move) continue;
    delete next[dir];
    next[move.to.relPath + dir.slice(move.from.relPath.length)] = shut;
    changed = true;
  }
  // Out of an entry of its own and into a folder that shows it: what was in sight there stays in sight.
  for (const { from, to, folder } of moves) {
    if (from.folderId === to.folderId || sidebarSections[`folder:${from.folderId}`] === false) continue;
    for (let at = to.relPath.indexOf("/"); at !== -1; at = to.relPath.indexOf("/", at + 1)) next[to.relPath.slice(0, at)] = false;
    if (folder) {
      for (const [dir, shut] of Object.entries(sidebarTreeCollapsed)) {
        if (dir === from.relPath || dir.startsWith(`${from.relPath}/`)) next[to.relPath + dir.slice(from.relPath.length)] = shut;
      }
    }
    changed = true;
  }
  if (changed) setSidebarCollapseState(sidebarSections, next);
}

/** Filemark trashed these: a tab held while the news came shows as gone now. */
export function followTrash(ids: readonly string[]): void {
  for (const id of ids) trashed.set(id, Date.now());
  let held = false;
  for (const id of [...leaving.keys()]) {
    if (!wasTrashed(id)) continue;
    leaving.delete(id);
    held = true;
  }
  if (held) applySnapshots([], { all: false });
}

/** Folders seen for the first time start closed, as in the extension. */
export function collapseNewFolders(files: Record<string, LibraryFile>): void {
  const { sidebarTreeCollapsed, sidebarSections, setSidebarCollapseState } = useLibrary.getState();
  const next = { ...sidebarTreeCollapsed };
  let added = false;
  for (const file of Object.values(files)) {
    for (let at = file.path.indexOf("/"); at !== -1; at = file.path.indexOf("/", at + 1)) {
      const dir = file.path.slice(0, at);
      if (dir in next) continue;
      next[dir] = true;
      added = true;
    }
  }
  if (added) setSidebarCollapseState(sidebarSections, next);
}

let scrollTimer = 0;

/** Pinned and preview tabs as the window keeps them: by file id. */
const marksOf = ({ pinned, preview }: Pick<Tabs, "pinned" | "preview">): { pinned: string[]; preview: string | null } => ({
  pinned: pinned.map(fileId),
  preview: preview && fileId(preview),
});

/** The open tabs as addresses. */
export function shownTabs(): Tabs {
  const { openTabs, activeFileId } = useLibrary.getState();
  const { pinned, preview } = useGroups.getState();
  const address = (id: string): FileAddress[] => {
    const tab = addressOfId(id);
    return tab ? [tab] : [];
  };
  const one = (id: string | null): FileAddress | null => (id ? (address(id)[0] ?? null) : null);
  return { tabs: openTabs.flatMap(address), active: one(activeFileId), pinned: pinned.flatMap(address), preview: one(preview) };
}

/** Saves now, tagged with the group the tabs belong to. */
export function saveSession(): Promise<void> {
  window.clearTimeout(scrollTimer);
  const { openTabs } = useLibrary.getState();
  return bridge.saveSession({
    group: useGroups.getState().current,
    ...shownTabs(),
    scroll: Object.fromEntries(openTabs.flatMap((id) => (scroll[id] ? [[id, Math.round(scroll[id])]] : []))),
    ...splitToSave(),
  });
}

/**
 * Shows other tabs in one step, so no other change can mix into them. With
 * `scroll` the read positions are replaced too (another group is shown).
 * `remember` keeps the tabs that leave for "Reopen closed tab".
 */
export function showTabs(next: Tabs, opts: { scroll?: Record<string, number>; remember: boolean }): void {
  showing = true;
  try {
    useGroups.setState(marksOf(next));
    showTabsNow(next, opts);
  } finally {
    showing = false;
  }
  tidyShownTabs();
  void saveSession();
}

/** True while showTabs changes the tabs and their marks, which only fit
 *  together once both are set. */
let showing = false;

function showTabsNow(next: Tabs, opts: { scroll?: Record<string, number>; remember: boolean }): void {
  const state = useLibrary.getState();
  const files = buildFiles(state.files, next.tabs);
  const openTabs = [...new Set(next.tabs.map(fileId))].filter((id) => isTab(files, id));
  const wanted = next.active && fileId(next.active);
  const activeFileId = wanted && isTab(files, wanted) ? wanted : null;
  if (opts.scroll) scroll = { ...opts.scroll };
  // The guard skips a file that froze the window, as when a tab is clicked.
  if (activeFileId && activeFileId !== state.activeFileId && files[activeFileId]) void arm(activeFileId, files[activeFileId].name);
  const apply = (): void => useLibrary.setState({ files, openTabs, activeFileId });
  if (opts.remember) apply();
  else quietly(apply);
}

export const savedScroll = {
  load: (id: string): number | undefined => scroll[id],
  save(id: string, top: number): void {
    scroll[id] = top;
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(() => void saveSession(), SCROLL_SAVE_MS);
  },
};

/**
 * Pinned tabs come first and only open tabs are pinned or the preview,
 * whatever changed the tabs: a click, a drag, the command line.
 */
function tidyShownTabs(): void {
  const shown = shownTabs();
  const tidy = tidyTabs(shown);
  const marks = marksOf(tidy);
  const { pinned, preview } = useGroups.getState();
  if (marks.preview !== preview || marks.pinned.join("\n") !== pinned.join("\n")) useGroups.setState(marks);
  const order = tidy.tabs.map(fileId);
  const { openTabs } = useLibrary.getState();
  if (order.length === openTabs.length && order.some((id, i) => id !== openTabs[i])) quietly(() => useLibrary.setState({ openTabs: order }));
}

/** Saves tabs on every change, and scroll once it rests. */
export function keepSessionSaved(): void {
  useLibrary.subscribe((now, before) => {
    if (showing) return;
    if (now.openTabs !== before.openTabs) tidyShownTabs();
    if (now.openTabs !== before.openTabs || now.activeFileId !== before.activeFileId) void saveSession();
  });
  useGroups.subscribe((now, before) => {
    if (!showing && (now.pinned !== before.pinned || now.preview !== before.preview)) void saveSession();
  });
  window.addEventListener("pagehide", () => {
    void saveSession();
    // A page that can still leave is not frozen by the file it shows.
    const { activeFileId } = useLibrary.getState();
    if (activeFileId) void settle(activeFileId);
  });
}

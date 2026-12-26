import type { StorageAdapter } from "@filemark/core";
import { fileExt } from "@/app/fs";
import { isSupported } from "@/app/registry";
import { settle } from "@/app/renderGuard";
import { sessionHandles } from "@/app/sessionHandles";
import { isFormatEnabled, useSettings } from "@/app/settings";
import { KEYS, useLibrary, type LibraryFile, type LibraryFolder } from "@/app/store";
import { arm } from "@/app/renderGuard";
import { fileId, type FileAddress, type FileChange, type FileEntry, type FolderSnapshot, type ProjectSession } from "../../shared/contract";
import { tidyTabs, type Tabs } from "../../shared/tabOps";
import { LABELS_KEY, MARKS_KEY } from "../../shared/shelfKeys";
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

export { fileId };

export function addressOf(file: LibraryFile): FileAddress {
  return { folderId: file.folderId ?? "", relPath: file.path };
}

/** Every file the folders hold right now. */
export function* filesOnDisk(): Iterable<FileEntry> {
  for (const { files } of snapshots.values()) yield* files;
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
      if (!isSupported(ext) || (!isFormatEnabled(settings, ext) && !openIds.has(id))) continue;
      const old = prev[id];
      out[id] =
        old && !old.missing && old.size === entry.size
          ? old
          : { ...marks[id], ...old, ...newFile(entry, entry.size), missing: undefined };
    }
  }
  for (const address of open) {
    const id = fileId(address);
    if (out[id] || !snapshots.has(address.folderId)) continue;
    out[id] = { ...marks[id], ...(prev[id] ?? newFile(address, 0)), missing: true };
  }
  return out;
}

function newFile({ folderId, relPath }: FileAddress, size: number): LibraryFile {
  const name = relPath.slice(relPath.lastIndexOf("/") + 1);
  return { id: fileId({ folderId, relPath }), name, ext: fileExt(name), path: relPath, folderId, size };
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

  const state = useLibrary.getState();
  const open = state.openTabs.flatMap((id) => (state.files[id] ? [addressOf(state.files[id])] : []));
  const files = buildFiles(state.files, open);
  const openTabs = state.openTabs.filter((id) => files[id]);
  const fileRevs = { ...state.fileRevs };
  for (const change of opts.changes ?? []) {
    const id = fileId(change);
    // The kept text is old now. Search reads the file again without it.
    if (files[id]?.content !== undefined) files[id] = { ...files[id], content: undefined };
    if (openTabs.includes(id) || otherTabIds().includes(id)) fileRevs[id] = (fileRevs[id] ?? 0) + 1;
  }
  const active = state.activeFileId;
  const closed = active !== null && !files[active];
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
  const { openTabs, activeFileId, files } = useLibrary.getState();
  const { pinned, preview } = useGroups.getState();
  const address = (id: string): FileAddress[] => (files[id] ? [addressOf(files[id])] : []);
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
  const openTabs = [...new Set(next.tabs.map(fileId))].filter((id) => files[id]);
  const wanted = next.active && fileId(next.active);
  const activeFileId = wanted && files[wanted] ? wanted : null;
  if (opts.scroll) scroll = { ...opts.scroll };
  // The guard skips a file that froze the window, as when a tab is clicked.
  if (activeFileId && activeFileId !== state.activeFileId) void arm(activeFileId, files[activeFileId]!.name);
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

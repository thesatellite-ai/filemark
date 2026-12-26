import type { StorageAdapter } from "@filemark/core";
import { fileExt } from "@/app/fs";
import { isSupported } from "@/app/registry";
import { settle } from "@/app/renderGuard";
import { sessionHandles } from "@/app/sessionHandles";
import { isFormatEnabled, useSettings } from "@/app/settings";
import { KEYS, useLibrary, type LibraryFile, type LibraryFolder } from "@/app/store";
import type { FileAddress, FileChange, FileEntry, FolderSnapshot, ProjectSession } from "../../shared/contract";
import { bridge } from "./bridge";
import { dirHandle, FolderFileHandles } from "./handles";

/**
 * Keeps the shell's library equal to the project's folders on disk.
 *
 * The files and folders always come from the main process. Only what the user
 * added to them is stored: stars and tags ("marks") and folder names.
 */

type Mark = Pick<LibraryFile, "starred" | "tags">;

const MARKS_KEY = "marks";
const LABELS_KEY = "folderLabels";
const SCROLL_SAVE_MS = 400;

const snapshots = new Map<string, FolderSnapshot>();
let marks: Record<string, Mark> = {};
let labels: Record<string, string> = {};
let saved: Pick<ProjectSession, "tabs" | "active"> = { tabs: [], active: null };
let scroll: Record<string, number> = {};

export const fileId = (file: FileAddress): string => `${file.folderId}:${file.relPath}`;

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
    if (openTabs.includes(id)) fileRevs[id] = (fileRevs[id] ?? 0) + 1;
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

function saveSession(): void {
  window.clearTimeout(scrollTimer);
  const { openTabs, activeFileId, files } = useLibrary.getState();
  const address = (id: string): FileAddress[] => (files[id] ? [addressOf(files[id])] : []);
  void bridge.saveSession({
    tabs: openTabs.flatMap(address),
    active: activeFileId ? (address(activeFileId)[0] ?? null) : null,
    scroll: Object.fromEntries(openTabs.flatMap((id) => (scroll[id] ? [[id, Math.round(scroll[id])]] : []))),
  });
}

export const savedScroll = {
  load: (id: string): number | undefined => scroll[id],
  save(id: string, top: number): void {
    scroll[id] = top;
    window.clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(saveSession, SCROLL_SAVE_MS);
  },
};

/** Saves tabs on every change, and scroll once it rests. */
export function keepSessionSaved(): void {
  useLibrary.subscribe((now, before) => {
    if (now.openTabs !== before.openTabs || now.activeFileId !== before.activeFileId) saveSession();
  });
  window.addEventListener("pagehide", () => {
    saveSession();
    // A page that can still leave is not frozen by the file it shows.
    const { activeFileId } = useLibrary.getState();
    if (activeFileId) void settle(activeFileId);
  });
}

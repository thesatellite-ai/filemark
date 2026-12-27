import type { FileAddress, FileEntry } from "../contract";
import type { LinksUpdate } from "./links";

/**
 * Changing files on disk. Main does every write, after one path check; a
 * window and the command line send the same requests. A window names files by
 * address (always in its own project), the command line by absolute path.
 */
export type EntryRef = FileAddress | { path: string };

export type EntryKind = "file" | "folder";

/** A file or folder after a change, in both forms. */
export interface EntryPlace extends FileAddress {
  path: string;
  kind: EntryKind;
}

/** The disk state a text was read at. A save compares the content, not only the time. */
export interface DiskVersion {
  /** sha256 of the bytes, hex. */
  hash: string;
  size: number;
  mtimeMs: number;
}

/** How the file was written, kept on save so only what was typed changes. */
export interface TextFormat {
  bom: boolean;
  /** The line ending of the file; "\n" for a file with none. A save writes the text with it. */
  eol: "\n" | "\r\n";
  /** Lines end with both kinds: the text is written back as it is. */
  mixed: boolean;
}

export interface TextForEdit {
  file: EntryPlace;
  /** Without BOM; lines end with "\n" unless `format.mixed`. Empty when `readOnly`. */
  text: string;
  version: DiskVersion;
  format: TextFormat;
  /** Why it opens for reading only: not UTF-8 text, too large. */
  readOnly?: string;
}

export type SaveAnswer =
  | { kind: "saved"; file: EntryPlace; version: DiskVersion }
  /** The disk changed since `version`; nothing was written. `disk` is null when the file is gone. */
  | { kind: "conflict"; file: EntryPlace; disk: { text: string; version: DiskVersion } | null };

/** One change on disk. Tabs, stars, notes and the rest follow `moved`. */
export type EntryChange =
  | { op: "created"; to: EntryPlace }
  | { op: "moved"; from: EntryPlace; to: EntryPlace }
  | { op: "copied"; from: EntryPlace; to: EntryPlace }
  /** In headless runs `trash` is the test home's trash folder. */
  | { op: "trashed"; from: EntryPlace; trash: string };

export interface EditResult {
  changes: EntryChange[];
  /** What `undo` would take back now, as a menu would say it ("Undo Rename"); null when nothing. */
  undo: string | null;
  /** What `redo` would do again now ("Redo Rename"); null when nothing. */
  redo: string | null;
  /** After an undo or redo of a rename or move: the links it put back, and those that stay (skipped says why). */
  links?: LinksUpdate;
}

/** Text typed in a window and not saved yet; kept by main so it survives a crash. */
export interface UnsavedText {
  file: EntryPlace;
  text: string;
  /** The disk state the text was typed on. */
  version: DiskVersion | null;
  savedAt: number;
}

/** Every file and folder of a project folder, when "show all files" is on. */
export interface FolderListing {
  folderId: string;
  /** The project lists every file (the "show all files" switch). */
  showAll: boolean;
  files: FileEntry[];
  /** Folders with nothing shown inside, relative paths, so they stay visible. */
  emptyFolders: string[];
}

export interface OpenWithApp {
  name: string;
  /** The app's bundle path. */
  path: string;
  isDefault: boolean;
}

/** Window -> main, through `DesktopBridge.edit`. Same handling as the command line's. */
export type EditCall =
  /** `name` may hold "/": the folders on the way are made too. `text` only for a file. */
  /** `data`: the bytes as base64 (a pasted image), for a file only, never with `text`. */
  | { cmd: "create"; parent: EntryRef; name: string; kind: EntryKind; text?: string; data?: string }
  /** Only the last part of the path changes; a change of capitals only is a rename too. */
  | { cmd: "rename"; entry: EntryRef; name: string }
  | { cmd: "move"; entries: EntryRef[]; to: EntryRef }
  /** `keepBoth`: a taken name gets " copy" (paste, duplicate) instead of failing.
   *  A source may be any path on the Mac (a Finder drop); `to` is always inside the project. */
  | { cmd: "copy"; entries: EntryRef[]; to: EntryRef; keepBoth: boolean }
  /** A copy next to each, named "x copy". */
  | { cmd: "duplicate"; entries: EntryRef[] }
  /** To the Trash. A folder with something inside needs `recursive`. */
  | { cmd: "trash"; entries: EntryRef[]; recursive: boolean }
  /** Takes back the last create, rename, move, copy or duplicate of this project. */
  | { cmd: "undo" }
  /** Does again what the last undo took back. */
  | { cmd: "redo" }
  | { cmd: "read"; entry: EntryRef }
  /** Writes only when the disk still has `version`; `version` null: a new file, never replacing one. */
  | { cmd: "save"; entry: EntryRef; text: string; version: DiskVersion | null }
  | { cmd: "unsaved-get"; entry: EntryRef }
  | { cmd: "unsaved-set"; entry: EntryRef; text: string; version: DiskVersion | null }
  | { cmd: "unsaved-delete"; entry: EntryRef }
  | { cmd: "unsaved-list" }
  /** Kept per project; the listing comes back, and with each `files-changed` while on. */
  | { cmd: "show-all"; on: boolean }
  | { cmd: "listing" }
  | { cmd: "reveal"; entries: EntryRef[] }
  /** The Mac's Terminal in the folder (a file's own folder). */
  | { cmd: "terminal"; entry: EntryRef }
  | { cmd: "open-with-apps"; entry: EntryRef }
  /** `app`: a path from `open-with-apps`; none: the default app. */
  | { cmd: "open-with"; entry: EntryRef; app?: string }
  | { cmd: "share"; entries: EntryRef[] };

export interface EditCallAnswer {
  create: EditResult;
  rename: EditResult;
  move: EditResult;
  copy: EditResult;
  duplicate: EditResult;
  trash: EditResult;
  undo: EditResult;
  redo: EditResult;
  read: TextForEdit;
  save: SaveAnswer;
  "unsaved-get": UnsavedText | null;
  "unsaved-set": null;
  "unsaved-delete": null;
  "unsaved-list": UnsavedText[];
  "show-all": FolderListing[];
  listing: FolderListing[];
  reveal: null;
  terminal: null;
  "open-with-apps": OpenWithApp[];
  "open-with": null;
  share: null;
}

/** The command line's form: paths, and a project where no path names one. */
export type EditRequest =
  | { cmd: "file.new"; path: string; text?: string }
  | { cmd: "file.mkdir"; path: string }
  /** `updateLinks`: links elsewhere that pointed at the old place are rewritten; without it they are only listed. */
  | { cmd: "file.rename"; path: string; name: string; updateLinks: boolean }
  | { cmd: "file.move"; paths: string[]; to: string; updateLinks: boolean }
  | { cmd: "file.copy"; paths: string[]; to: string }
  | { cmd: "file.duplicate"; paths: string[] }
  | { cmd: "file.delete"; paths: string[]; recursive: boolean }
  | { cmd: "file.undo"; project: string }
  | { cmd: "file.redo"; project: string }
  /** Text from standard input. `create`: may make a new file. `force`: replaces the disk text even
   *  while the window holds unsaved text (which stays the window's). */
  | { cmd: "file.write"; path: string; text: string; create: boolean; force: boolean }
  | { cmd: "file.unsaved"; project: string }
  | { cmd: "file.show-all"; project: string; on: boolean }
  | { cmd: "file.terminal"; path: string }
  /** `app`: a name or bundle path; `list`: only the apps that can open it. */
  | { cmd: "file.open-with"; path: string; app?: string; list: boolean }
  /** These four act in the project's window, which holds the editor. */
  | { cmd: "file.edit"; path: string; on: boolean; preview: boolean }
  /** `path` absent: every file with unsaved text in the project. */
  | { cmd: "file.save"; project: string; path?: string }
  | { cmd: "file.revert"; path: string }
  /** `with` absent: the window's unsaved text against the disk. */
  /** `diff`: print the differences instead of opening a tab. */
  | { cmd: "file.compare"; path: string; with?: string; diff?: boolean };

/** Main -> window for the editor commands; the window answers as for other requests. */
export type EditWindowRequest =
  | { ask: "edit.open"; file: FileAddress; on: boolean; preview: boolean }
  /** Answers the files it saved, and the ones that met a conflict. */
  | { ask: "edit.save"; file: FileAddress | null }
  | { ask: "edit.revert"; file: FileAddress }
  | { ask: "edit.compare"; file: FileAddress; with: FileAddress | null }
  /** The window or the app is closing while the window holds unsaved text:
   *  it asks Save / Don't Save / Cancel. Answers true to go on closing. */
  | { ask: "edit.closing"; why: "window" | "quit" };

/** What `edit.save` answers. */
export interface SavedFiles {
  saved: EntryPlace[];
  conflicts: EntryPlace[];
}

/** Main -> window, after a change on disk, so its tabs, tree and editors follow. */
export type EditWindowEvent = { type: "files-edited"; result: EditResult };

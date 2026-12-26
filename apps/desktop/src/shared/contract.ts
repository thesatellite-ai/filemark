/**
 * The one contract between the main process, the windows and the CLI.
 *
 * - Main owns all state on disk and all file access.
 * - A window shows exactly one project and talks to main through `DesktopBridge`.
 * - The CLI talks to main through a local socket, with `CliRequest` / `CliResponse`.
 *
 * Nothing here can write to a user's project folder. That is on purpose:
 * Filemark is a reader.
 */

import type { WindowAction } from "./menuCommands";

/** Where a folder lives. Only "local" exists today; the field is stored from
 *  the start so a folder on another machine can be added without a migration. */
export type FolderSource = { kind: "local" };

export interface ProjectFolder {
  id: string;
  /** Absolute path, symlinks kept as the user gave them. */
  path: string;
  /** Name shown in the sidebar. Defaults to the folder's own name. */
  label: string;
  source: FolderSource;
}

export interface Project {
  id: string;
  name: string;
  folders: ProjectFolder[];
  addedAt: number;
  lastOpenedAt: number | null;
}

/** A file, addressed the same way everywhere (window, main, CLI). */
export interface FileAddress {
  folderId: string;
  /** Path relative to the folder, "/" separated. */
  relPath: string;
}

export interface FileEntry extends FileAddress {
  name: string;
  size: number;
  mtimeMs: number;
}

/** What a closed project needs in order to reopen as it was left. */
export interface ProjectSession {
  tabs: FileAddress[];
  active: FileAddress | null;
  /** Scroll offset in px, keyed by `${folderId}:${relPath}`. */
  scroll: Record<string, number>;
  bounds: { x: number; y: number; width: number; height: number } | null;
}

export interface FolderSnapshot {
  folder: ProjectFolder;
  /** True when the folder is not on disk right now (moved, unmounted). */
  missing: boolean;
  files: FileEntry[];
}

export interface FileChange extends FileAddress {
  type: "added" | "changed" | "removed";
}

/** Where to scroll after opening a file. */
export interface OpenTarget {
  line?: number;
  heading?: string;
}

/** Main -> window. */
export type WindowEvent =
  | { type: "files-changed"; changes: FileChange[]; folders: FolderSnapshot[] }
  | { type: "project-changed"; project: Project; folders: FolderSnapshot[] }
  | { type: "open-file"; file: FileAddress; target: OpenTarget }
  | { type: "close-tab"; file: FileAddress }
  /** Chosen in the Mac menu. The id is one from the window's own list of commands. */
  | { type: "run-command"; id: string }
  /** A project was added, renamed, removed, opened or closed. */
  | { type: "projects-changed" }
  /** Shared settings (theme, formats) changed in another window. */
  | { type: "settings-changed"; key: string };

/** Which shelf a stored value belongs to. */
export type StorageScope =
  /** Shared by every window: theme, formats, shortcuts. */
  | "global"
  /** This project's window only: sidebar, panels, revisions. */
  | "project";

export interface ProjectListing extends Project {
  /** It has a window right now. */
  open: boolean;
}

/** Exposed to the window as `window.filemarkDesktop`. */
export interface DesktopBridge {
  /** Null in the start window, which has no project yet. */
  boot(): Promise<{
    project: Project | null;
    folders: FolderSnapshot[];
    session: ProjectSession;
    version: string;
  }>;
  readFile(file: FileAddress): Promise<Uint8Array>;

  /** Absolute path of a dropped File (Electron webUtils). */
  pathForDrop(file: File): string;
  /** From the start window: makes projects. From a project window: adds folders. */
  dropPaths(paths: string[]): Promise<void>;
  pickFolder(): Promise<void>;

  listProjects(): Promise<ProjectListing[]>;
  /** The system's folder picker. Empty when cancelled. */
  chooseFolders(): Promise<string[]>;
  /** Which of the paths are folders, and the project that has all of them. */
  checkFolders(paths: string[]): Promise<{ folders: { path: string; name: string }[]; existing: Project | null }>;
  /** Makes a project and opens its window. Needs a folder or a name; without a
   *  name it is called like the first folder. Folders that already are a
   *  project open that one instead. */
  createProject(paths: string[], name?: string): Promise<void>;
  /** Picks folders and opens each as its own project. */
  openFolderAsProject(): Promise<void>;
  /** The window that lists every project. */
  openStartWindow(): Promise<void>;
  openProject(projectId: string): Promise<void>;
  renameProject(projectId: string, name: string): Promise<void>;
  /** Forgets the project in Filemark. Never touches its folders. */
  removeProject(projectId: string): Promise<void>;
  removeFolder(projectId: string, folderId: string): Promise<void>;

  windowAction(action: WindowAction): Promise<void>;
  /** Looks at every folder again. Returns how many files had changed. */
  rescanFolders(): Promise<number>;
  /** Where Filemark keeps its own data. */
  dataFolder(): Promise<string>;
  showDataFolder(): Promise<void>;

  saveSession(session: Omit<ProjectSession, "bounds">): Promise<void>;

  storageGet(scope: StorageScope, key: string): Promise<unknown>;
  storageSet(scope: StorageScope, key: string, value: unknown): Promise<void>;
  storageDelete(scope: StorageScope, key: string): Promise<void>;

  copyPath(file: FileAddress): Promise<void>;
  revealInFinder(file: FileAddress): Promise<void>;
  openInEditor(file: FileAddress): Promise<void>;
  openExternal(url: string): Promise<void>;

  onEvent(listener: (event: WindowEvent) => void): () => void;
}

/** CLI -> main, one JSON object per line over the local socket.
 *  `project` accepts an id, a name or a path inside the project. */
export type CliRequest =
  | { cmd: "status" }
  | { cmd: "project.list" }
  | { cmd: "project.add"; paths: string[]; name?: string; open: boolean; background: boolean }
  | { cmd: "project.open"; project: string; background: boolean }
  | { cmd: "project.close"; project: string }
  | { cmd: "project.rename"; project: string; name: string }
  | { cmd: "project.remove"; project: string }
  | { cmd: "folder.add"; project: string; path: string }
  | { cmd: "folder.remove"; project: string; path: string }
  | { cmd: "file.list"; project: string }
  | { cmd: "file.open"; path: string; target: OpenTarget; background: boolean }
  | { cmd: "tab.list"; project: string }
  | { cmd: "tab.close"; path: string }
  | { cmd: "search"; project: string; query: string; limit: number };

export type CliResponse =
  | { ok: true; data: unknown }
  | { ok: false; error: { code: CliErrorCode; message: string } };

export type CliErrorCode =
  | "not_found"
  | "ambiguous"
  | "invalid"
  | "not_supported"
  | "internal";

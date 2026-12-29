import type { CommandData } from "../cli/help";
import type { WindowRequest } from "./requests";
import type { GroupRequest } from "./requests/groups";
import type { SearchBatch, SearchCall } from "./requests/find";
import type { LinkCall, LinkCallAnswer } from "./requests/links";
import type { GithubCall, GithubCallAnswer, GithubWindowEvent } from "./requests/github";
import type { ReviewCall, ReviewCallAnswer } from "./requests/review";
import type { ImageBytes } from "./requests/images";
import type { EditCall, EditCallAnswer, EditWindowEvent } from "./requests/edit";

/**
 * The one contract between the main process, the windows and the CLI.
 *
 * - Main owns all state on disk and all file access.
 * - A window shows exactly one project and talks to main through `DesktopBridge`.
 * - The CLI talks to main through a local socket, with `CliRequest` / `CliResponse`.
 *
 * Only main writes to a project's folders, through `edit`, and only when a
 * person or a command asks: never outside the project's folders, never over
 * an existing file by surprise, and a delete goes to the Trash. Reading needs
 * no write: a file always opens for reading first.
 */

import type { WindowAction } from "./menuCommands";

/** Where a folder comes from. Either way its files are on this disk, at `path`. */
export type FolderSource = { kind: "local" } | GithubSource;

/** A folder Filemark got from GitHub; `path` is inside its copy of the repository. */
export interface GithubSource {
  kind: "github";
  host: string;
  owner: string;
  repo: string;
  /** Branch, tag or full commit. */
  ref: string;
  refKind: "branch" | "tag" | "commit";
  /** The folder of the repository that is shown; "" for all of it. */
  dir: string;
  /** Only this file of `dir`, when the link was one of a file. */
  file?: string;
  /** The host name of an SSH link, which may be an alias of ~/.ssh/config. */
  ssh?: string;
}

export interface ProjectFolder {
  id: string;
  /** Absolute path, symlinks kept as the user gave them. */
  path: string;
  /** Name shown in the sidebar. Defaults to the folder's own name. */
  label: string;
  source: FolderSource;
  /** Only these of its files (relative paths) are in the project, as when a
   *  single file was dropped on it. Left out: the whole folder. See onlyFiles.ts. */
  only?: string[];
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

/** A file's id in the window's library, and its key in project storage. */
export const fileId = (file: FileAddress): string => `${file.folderId}:${file.relPath}`;

export interface FileEntry extends FileAddress {
  name: string;
  size: number;
  mtimeMs: number;
}

/** A named set of tabs in a project. */
export interface TabGroup {
  /** "default" for the one every project has. */
  id: string;
  name: string;
  /** Goes back to these tabs each time it is opened. */
  locked: boolean;
  tabs: FileAddress[];
  active: FileAddress | null;
  /** The first tabs, kept by "close others" and "close all". */
  pinned: FileAddress[];
  /** The tab that the next preview replaces. */
  preview: FileAddress | null;
  scroll: Record<string, number>;
  /** Side by side. Absent while the group shows one pane. */
  split?: Split;
}

/** The tabs of one pane and where the reader is in each. */
export interface PaneTabs {
  tabs: FileAddress[];
  active: FileAddress | null;
  pinned: FileAddress[];
  preview: FileAddress | null;
  scroll: Record<string, number>;
  /** How this pane shows each of its files, by id. Only the pane that is not
   *  active has them; the active one's are the project's (`lib:views`). A file
   *  left out (an older session) is shown as there. */
  views?: Record<string, ViewMode>;
}

export type PaneSide = "left" | "right";

/** How a file is shown. */
export type ViewMode = "rendered" | "raw" | "github";

/**
 * Two panes side by side. The tabs next to it (of the group or the session)
 * are the active pane, the one keys and commands act on; switching panes
 * swaps them with `other`. So an older version opens the active pane alone.
 */
export interface Split {
  other: PaneTabs;
  /** Where the active pane is. */
  side: PaneSide;
  /** The left pane's share of the width. */
  ratio: number;
  /** Scrolling one side scrolls the other: matching headings line up. */
  together?: boolean;
}

/** The narrowest share of the width a pane can have. */
export const MIN_PANE_SHARE = 0.2;

/** What the window shows of its project. */
export type ShownTabs = Pick<ProjectSession, "group" | "tabs" | "active" | "pinned" | "preview" | "scroll" | "split">;

/** What a closed project needs in order to reopen as it was left. */
export interface ProjectSession {
  /** In order, Default first. */
  groups: TabGroup[];
  /** Id of the group that is shown. */
  group: string;
  /** What the window shows now. Version 0.1.0 knows only these. */
  tabs: FileAddress[];
  active: FileAddress | null;
  pinned: FileAddress[];
  preview: FileAddress | null;
  /** Scroll offset in px, keyed by `${folderId}:${relPath}`. */
  scroll: Record<string, number>;
  bounds: { x: number; y: number; width: number; height: number } | null;
  /** Side by side. Absent while one pane shows. */
  split?: Split;
}

export interface FolderSnapshot {
  folder: ProjectFolder;
  /** True when the folder is not on disk right now (moved, unmounted). */
  missing: boolean;
  files: FileEntry[];
  /** Folders with nothing shown inside that still show: made in Filemark, or all files are on. */
  emptyFolders?: string[];
}

export interface FileChange extends FileAddress {
  type: "added" | "changed" | "removed";
  /** Filemark saved, moved or trashed it: the editor holding this text must
   *  not reload, it is not unread, and a window that followed the move from
   *  `files-edited` does not show it as gone. */
  own?: boolean;
}

/** Where to show a file: a place to scroll to, and the pane. */
export interface OpenTarget {
  line?: number;
  heading?: string;
  /** In the other pane of side by side, made when there is none. */
  beside?: boolean;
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
  | { type: "settings-changed"; key: string }
  /** settings.jsonc was read again: whether it can be used, and what is wrong in it. */
  | { type: "settings-file"; check: SettingsFileCheck }
  /** Answer with `answerRequest`. */
  | { type: "request"; id: number; request: WindowRequest }
  /** Another tab group is shown now, or the groups changed. */
  | { type: "groups-changed"; session: ProjectSession; switched: boolean }
  /** Part of the results of a search the window's search panel started. */
  | { type: "search-results"; batch: SearchBatch }
  /** Notes, reviews or changes of this project are different now. */
  | { type: "review-changed" }
  /** How many lines "Needs you" has. */
  | { type: "needs-changed"; count: number }
  /** Files or folders were made, renamed, moved, copied or trashed; tabs follow `moved`. */
  | EditWindowEvent
  /** A folder from GitHub is being got or updated; something to tell the person. */
  | GithubWindowEvent;

/** Something in settings.jsonc, at a line and column (from 1). */
export interface SettingsFileProblem {
  line: number;
  column: number;
  /** The setting it is about, when it is about one. */
  name?: string;
  reason: string;
}

export interface SettingsFileCheck {
  path: string;
  /** False when the file can't be read as a whole: the last good values stay in use. */
  ok: boolean;
  /** Why it can't be read (ok is false). */
  errors: SettingsFileProblem[];
  /** Values left out (a wrong value) and names Filemark does not know. */
  warnings: SettingsFileProblem[];
  /** What this start changed in the file by itself (values Filemark 0.1.1 set after the move). Not a problem. */
  notes?: string[];
}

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

/** A key the Mac keeps for itself: "Ctrl+Digit1", "Switch to Desktop 1". */
export interface SystemKey {
  code: string;
  name: string;
}

/** Exposed to the window as `window.filemarkDesktop`. */
export interface DesktopBridge {
  /** Null in the start window, which has no project yet. */
  boot(): Promise<{
    project: Project | null;
    folders: FolderSnapshot[];
    session: ProjectSession;
    version: string;
    /** Digit keys the Mac keeps for itself, so they never reach the window. */
    systemKeys: SystemKey[];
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
  /** Makes a project and opens its window. Needs a folder, a link to GitHub or a
   *  name; without a name it is called like the first of them. Folders that
   *  already are a project open that one instead. The links are got in its window. */
  createProject(paths: string[], name?: string, links?: string[]): Promise<void>;
  /** Picks folders and opens each as its own project. */
  openFolderAsProject(): Promise<void>;
  /** The window that lists every project. */
  openStartWindow(): Promise<void>;
  openProject(projectId: string): Promise<void>;
  renameProject(projectId: string, name: string): Promise<void>;
  /** Forgets the project in Filemark. Never touches its folders. */
  removeProject(projectId: string): Promise<string | null>;
  /** Both say where a copy from GitHub was kept, and why, when one was. */
  removeFolder(projectId: string, folderId: string): Promise<string | null>;
  /** Folders from GitHub, for the window's own project. */
  github<C extends GithubCall>(call: C): Promise<GithubCallAnswer[C["cmd"]]>;

  windowAction(action: WindowAction): Promise<void>;
  /** Looks at every folder again. Returns how many files had changed. */
  rescanFolders(): Promise<number>;
  /** Where Filemark keeps its own data. */
  dataFolder(): Promise<string>;
  showDataFolder(): Promise<void>;

  /** What the window shows, with the group it belongs to. A save for a group
   *  that is no longer shown is dropped. */
  saveSession(session: ShownTabs): Promise<void>;
  /** Group and tab changes, the same as on the command line, always for the
   *  window's own project. Answers like the command does. */
  groups(request: GroupRequest): Promise<unknown>;
  /** Paths a link in a document means, outside the window's own folders. */
  links<C extends LinkCall>(call: C): Promise<LinkCallAnswer[C["cmd"]]>;
  /** Changes files on disk, reads text for editing, keeps unsaved text. Absent where the host only reads. */
  edit<C extends EditCall>(call: C): Promise<EditCallAnswer[C["cmd"]]>;
  /** Notes, reviews, changes made outside Filemark, the document check and "Needs you". */
  review<C extends ReviewCall>(call: C): Promise<ReviewCallAnswer[C["cmd"]]>;
  /** Starts or stops a search of the search panel; see `search-results`. */
  search(call: SearchCall): Promise<void>;

  storageGet(scope: StorageScope, key: string): Promise<unknown>;
  storageSet(scope: StorageScope, key: string, value: unknown): Promise<void>;
  storageDelete(scope: StorageScope, key: string): Promise<void>;

  copyPath(file: FileAddress): Promise<void>;
  /** Through main, so tests never reach the real clipboard. */
  copyText(text: string): Promise<void>;
  /** Before images are drawn, which can take longer than the click that asked
   *  for them: false when `filemark ui` asked, since a Mac box would open or
   *  the clipboard change under the person. */
  imagesReady(to: "save" | "copy"): Promise<boolean>;
  /** Writes images where the user picks: one file, or a folder for several.
   *  The paths written, or null when cancelled. Never over another file, unless
   *  the user picked that file. `about` names the document. */
  saveImages(files: ImageBytes[], about: string): Promise<{ paths: string[]; where: string } | null>;
  copyImage(png: Uint8Array): Promise<void>;
  /** A picture on the web that the page may show but not read. */
  readPicture(url: string): Promise<{ type: string; data: Uint8Array }>;
  revealInFinder(file: FileAddress): Promise<void>;
  openInEditor(file: FileAddress): Promise<void>;
  openExternal(url: string): Promise<void>;

  /** Every command of the command line, for the Help page. */
  commandHelp(): Promise<CommandData[]>;

  /** settings.jsonc: where it is, its JSON schema (for completion in the editor) and its problems. */
  settingsFile(): Promise<{ path: string; schema: object; check: SettingsFileCheck }>;

  onEvent(listener: (event: WindowEvent) => void): () => void;
  answerRequest(id: number, response: CliResponse): void;
}

export type { CliRequest, WindowRequest } from "./requests";

/** A request as the command line sends it. `wakes`: it shows or changes
 *  something, so an app that was started without windows opens them now.
 *  `typedIn`: the folder the command ran in, for paths that begin with a
 *  folder's name in the sidebar. */
export type CliCall = import("./requests").CliRequest & { wakes?: boolean; typedIn?: string };

export type CliResponse =
  | { ok: true; data: unknown; notes?: string[] }
  | { ok: false; error: { code: CliErrorCode; message: string }; notes?: string[] };

export type CliErrorCode =
  | "not_found"
  | "ambiguous"
  | "invalid"
  | "not_supported"
  /** The command needs the project's window and it is closed. The message names
   *  the command that opens it. */
  | "not_open"
  /** The window closed while it was asked something. */
  | "window_closed"
  /** Filemark was quit while the command waited for its answer: a normal end, not a fault. */
  | "app_closed"
  /** The command was typed wrong (exit 2): unknown word or option, a missing or extra argument. */
  | "usage"
  /** Filemark is not running and the command needs a live window. The message
   *  names the command that starts it. */
  | "not_running"
  /** The person pressed Cancel in the question the command caused (Save /
   *  Don't Save / Cancel): nothing was closed. */
  | "canceled"
  /** The disk refused a write: no permission, a read-only disk or folder, or
   *  no room left. The message names the file. */
  | "disk"
  /** GitHub has no such repository, or no account here may see it. */
  | "no_access"
  /** GitHub could not be reached. */
  | "offline"
  | "internal";

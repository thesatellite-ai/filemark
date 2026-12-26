import type { ComponentType } from "react";
import type { StorageAdapter, ThemeSettings } from "@filemark/core";
import type { LibraryFile } from "../store";
import type { Settings, ShortcutId } from "../settings";
import type { pickFolder } from "../fs";
import type { RevisionStorageAdapter } from "../revision";

/**
 * What the shell needs from the app it runs in. The Chrome extension is the
 * default (chromeHost.ts); another app calls `setHost()` before it renders.
 * The shell asks the host instead of calling `chrome.*` or guessing where it is.
 */
export interface HostCapabilities {
  /** Running inside someone else's page: one file, no library, not our URL. */
  injected: boolean;
  /** Folders carry their real path, so nobody has to paste one. */
  realPaths: boolean;
  /** The host reports file changes. No polling, rescan or reconnect. */
  liveReload: boolean;
  /** The host decides which files a folder holds, so the user can remove a
   *  folder but not a single file, and can't clear the whole library. */
  managedLibrary: boolean;
  /** Keep the active file in the page URL (`?file=<id>`). */
  urlSync: boolean;
  /** Remember web pages that were rendered. */
  webRecents: boolean;
  /** Browser permissions can be missing, so offer the setup page. */
  setup: boolean;
  /** The top bar is the window's title bar, so it can't disappear without
   *  leaving something to drag the window by. */
  titleBar: boolean;
}

/** One stored value with an optional change feed from other windows. */
export interface ValueStore<T> {
  get(): Promise<T | null>;
  set(value: T): Promise<void>;
  subscribe?(listener: (value: T | null) => void): void;
}

/** Real file actions. Without them the shell falls back to editor URL schemes. */
export interface HostFileActions {
  copyPath(file: LibraryFile): Promise<void>;
  reveal(file: LibraryFile): Promise<void>;
  openInEditor(file: LibraryFile): Promise<void>;
}

export interface Host {
  caps: HostCapabilities;
  /** App version for the toolbar. Empty hides it. */
  version(): string;

  /** Library, UI and per-document state. */
  storage: StorageAdapter;
  theme: ValueStore<ThemeSettings>;
  settings: ValueStore<Settings>;
  revisions: RevisionStorageAdapter;
  /** Where the render guard writes. Null turns the guard off. */
  guard(): RevisionStorageAdapter | null;

  openExternal(url: string): void;
  openSettings(): void;
  /** Opens the host's own help. Without it the button leads to the issues page. */
  openHelp?(): void;
  /** The host runs the shell's shortcuts itself, together with its own. */
  ownsShortcuts?: boolean;

  canPickFolder(): boolean;
  /** Null when cancelled, or when the host adds the folder by itself. */
  pickFolder(): ReturnType<typeof pickFolder>;
  /** Takes over a drop on the window. Called inside the drop event. */
  onDrop?(files: File[]): void;
  /** Takes over removing a folder. */
  removeFolder?(folderId: string): void;

  fileActions?: HostFileActions;
  /** Scroll offsets that outlive the window. */
  scroll?: {
    load(fileId: string): number | undefined;
    save(fileId: string, top: number): void;
  };

  /** Wording that depends on where the shell runs. */
  text: {
    openFolder: string;
    drop: string;
    /** What the sidebar belongs to: "library" or "project". */
    library: string;
    formats: string;
    settingsSubtitle: string;
    /** Shown in the task panel when there is no task at all. */
    noTasks: string;
    shortcuts?: Partial<Record<ShortcutId, string>>;
  };
  /** Extra classes for the top bar. */
  topBarClassName?: string;
  /** Replaces the brand button at the start of the top bar. */
  TopBarStart?: ComponentType;
  /** Extra buttons after the search button. */
  TopBarActions?: ComponentType;
  /** Replaces the welcome document when no file is open. */
  EmptyView?: ComponentType;
}

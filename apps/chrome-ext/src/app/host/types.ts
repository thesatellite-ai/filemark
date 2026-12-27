import type { TreeFiles } from "./treeFiles";
import type { ComponentType } from "react";
import type { AssetResolver, FileLinks, StorageAdapter, ThemeSettings } from "@filemark/core";
import type { LibraryFile, LibraryState } from "../store";
import type { NotesStore } from "../notes";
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
  /** A toolbar button's name and key as the host runs them, when its keys
   *  differ from the extension's. Without it the button's own title shows. */
  buttonTitle?(name: string, title: string): string | null;

  canPickFolder(): boolean;
  /** Null when cancelled, or when the host adds the folder by itself. */
  pickFolder(): ReturnType<typeof pickFolder>;
  /** Takes over a drop on the window. Called inside the drop event. */
  onDrop?(files: File[]): void;
  /** Takes a link dropped on the window from another app. Without it only
   *  files can be dropped. */
  onDropLink?(link: string): void;
  /** Takes over removing a folder. */
  removeFolder?(folderId: string): void;

  fileActions?: HostFileActions;
  /** The host follows links between files itself: `[[Name]]` and `file://`
   *  links render. Without it they render as they always did. */
  fileLinks?: FileLinks;
  /** `<Backlinks>` draws this many rows and a button for the rest. Left out: all. */
  backlinksShown?: number;
  /** Loads a document's images. Without it they load through the folder handle. */
  assets?(file: LibraryFile): AssetResolver;
  /** Scroll offsets that outlive the window. */
  scroll?: ScrollStore;

  /** Wording that depends on where the shell runs. */
  text: {
    openFolder: string;
    drop: string;
    /** Shown while a link is dragged over the window, with `onDropLink`. */
    dropLink?: string;
    /** What removing this folder means for the files on disk. Without it:
     *  they are not touched. */
    folderRemoval?: (folderId: string) => string | undefined;
    /** What the sidebar belongs to: "library" or "project". */
    library: string;
    formats: string;
    settingsSubtitle: string;
    /** Shown in the task panel when there is no task at all. */
    noTasks: string;
    /** Shown in quick search when nothing matches. Without it: "No matches". */
    noMatches?: string;
    shortcuts?: Partial<Record<ShortcutId, string>>;
    /** A warning for a picked key that a fixed key of the host (a menu item)
     *  already has. Without it, or when it gives nothing: no warning. */
    keyClash?: (code: string) => string | undefined;
  };
  /** What the top bar's sidebar button does. Without it: switch the sidebar on or off. */
  toggleSidebar?: () => void;
  /** Extra classes for the top bar. */
  topBarClassName?: string;
  /** Replaces the brand button at the start of the top bar. */
  TopBarStart?: ComponentType;
  /** Extra buttons after the search button. */
  TopBarActions?: ComponentType;
  /** Replaces the welcome document when no file is open. */
  EmptyView?: ComponentType;
  /** Floats over the top of the viewer, such as a find bar. */
  ViewerOverlay?: ComponentType;
  /** A line right above the document, such as breadcrumbs. Takes the file
   *  of its pane and, with several panes, the box that scrolls it. */
  DocumentBar?: ComponentType<{ fileId: string | null; box?: HTMLElement | null }>;
  /** A panel between the sidebar and the viewer, such as search results. */
  SidePanel?: ComponentType;
  /** The side panel in words, and how to close it, for when it cannot be drawn. */
  sidePanelPart?: { name: string; close(): void };
  /** Extra parts of the tab bar. Without them it is the plain list of tabs. */
  tabBar?: TabBarParts;
  /** Extra parts of the sidebar. Without them it works as in the extension. */
  sidebar?: SidebarParts;
  /** Two documents side by side. Without it there is one. */
  split?: SplitParts;
  /** Keeps review notes. Without it they last as long as the file is shown. */
  notes?: NotesStore;
  /** Editing files. Without it the shell only reads. */
  editor?: EditorParts;
  /** Folders that come from GitHub. Without it folders are on this computer. */
  github?: {
    /** Its own section of the Settings page. */
    Settings: ComponentType;
    /** Next to the button that adds a folder. */
    AddButton?: ComponentType;
  };
  /** On the Settings page, under its title: the host keeps every setting in a
   *  file the user can open and edit. Without it the page is all there is. */
  SettingsFile?: ComponentType;
  /** Tabs that show a page of the host, such as Settings, instead of a file.
   *  Without it every tab is a file. */
  pages?: PageParts;
}

/** A tab of the host's own: in the open tabs, never in the library's files. */
export interface PageParts {
  /** The name and icon of a page tab, and its tooltip when not the name; null when the id is a file's. */
  tabOf(id: string): { name: string; Icon: ComponentType<{ className?: string }>; title?: string } | null;
  /** Draws the page of a tab, in place of a document. */
  View: ComponentType<{ id: string; active: boolean }>;
}

/** The text of a file, typed into and saved by the host. */
export interface EditorParts {
  /** True while this side shows the file's text for editing instead of its page. */
  useEditing(fileId: string | null, side: PaneSide): boolean;
  /** The editor of one file on one side. */
  Editor: ComponentType<{ fileId: string; side: PaneSide; active: boolean }>;
  /** Text typed and not saved yet, which the page shows instead of the disk's; null: none. */
  useUnsavedText(fileId: string | null): string | null;
  /** Files with unsaved text, for a dot on their tab and in the sidebar. */
  useUnsaved(): ReadonlySet<string>;
  /** Asked before tabs close; false keeps them open. */
  canClose(fileIds: readonly string[]): Promise<boolean>;
  /** Its own section of the Settings page. */
  Settings: ComponentType;
}

/** Where the reader is in each file. */
export interface ScrollStore {
  load(fileId: string): number | undefined;
  save(fileId: string, top: number): void;
}

export type PaneSide = "left" | "right";

/**
 * A second pane beside the viewer. The shell's own tabs are the active pane;
 * the host keeps the other one and swaps them when the other becomes active.
 */
export interface SplitParts {
  /** Null while one pane shows. `side`: where the active pane is; `otherFile`:
   *  what the other pane shows; `ratio`: the left pane's share of the width;
   *  `otherHidden`: the window has no room for both, so only the active shows;
   *  `otherView`: how the other pane shows its file (the active one uses the
   *  view mode); `together`: scrolling one side scrolls the other. */
  useSplit(): {
    side: PaneSide;
    otherFile: string | null;
    ratio: number;
    otherHidden: boolean;
    otherView: LibraryState["viewMode"];
    together: boolean;
  } | null;
  /** The width both panes have together, so the host can tell when they fit. */
  setRoom(width: number): void;
  /** The other pane's tabs, for its tab strip. */
  useOtherTabs(): TabSource;
  /** Read places of the pane on this side. Each side keeps its own object. */
  scrollOf(side: PaneSide): ScrollStore;
  /** Makes the pane on this side the active one. */
  focus(side: PaneSide): void;
  /** Closes the pane on this side; its tabs join the other one. */
  close(side: PaneSide): void;
  /** A tab dragged to the other side: from the active one or to it, before or
   *  after a tab there, else at the end. */
  moveTab(fileId: string, fromActive: boolean, place?: { id: string; after: boolean }): void;
  /** The line between the panes, dragged to size them. */
  Divider: ComponentType;
}

/** Tabs that are not the shell's own, for a tab strip. */
export interface TabSource {
  tabs: readonly string[];
  active: string | null;
  marks: { pinned: readonly string[]; preview: string | null };
  activate(fileId: string): void;
  close(fileId: string): void;
  keep(fileId: string): void;
}

export interface TabBarParts {
  /** Shown before the tabs, and does not scroll with them. */
  Start: ComponentType;
  /** After the tabs. `overflow` is true while not all tabs fit. On the side
   *  of side by side that is not active, `otherSide` makes that side active,
   *  so what End lists or does is about its tabs. */
  End: ComponentType<{ overflow: boolean; otherSide?: () => void }>;
  /** True keeps the bar when no tab is open, so Start can still be reached. */
  useKeepEmpty(): boolean;
  /** Opens on right-click of a tab, at the pointer. On the side that is not
   *  active, that side becomes active first, so the menu acts on its tabs. */
  TabMenu?: ComponentType<{ fileId: string; x: number; y: number; onClose(): void }>;
  /** Pinned tabs (always the first ones) and the preview tab, by file id. */
  useMarks(): { pinned: readonly string[]; preview: string | null };
  /** A double click on a tab: the preview tab stays open. */
  keep(fileId: string): void;
  /** Unpins a pinned tab, from its pin button. */
  unpin(fileId: string): void;
}

export interface SidebarParts {
  /** How a file of the tree opens: "preview" for one click or Space, "keep"
   *  for a double click or Enter. */
  open(fileId: string, how: "preview" | "keep"): void;
  /** Files that changed since they were last read. */
  useUnread(): ReadonlySet<string>;
  markAllRead(): void;
  /** "Search in this folder": the host's search, limited to a folder of the
   *  tree (`dir` "" for the folder itself). Without it the folder's search
   *  button opens quick search on the folder. */
  searchFolder?(folderId: string, dir: string): void;
  /** A line under a folder's name, such as where it comes from. */
  FolderNote?: ComponentType<{ folderId: string }>;
  /** New, rename, move, copy, delete and the rest in the tree. Without it
   *  the tree only reads. */
  files?: TreeFiles;
}

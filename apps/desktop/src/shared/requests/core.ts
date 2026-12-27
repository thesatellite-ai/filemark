import type { FileAddress, OpenTarget, PaneSide, ViewMode } from "../contract";

/** What `side` changes. `focus` without a side goes to the other one. */
export type SideAction =
  | { kind: "open" }
  | { kind: "focus"; side?: PaneSide }
  | { kind: "move" }
  | { kind: "close" }
  | { kind: "together"; on: boolean }
  /** The left side's share of the width, in percent. */
  | { kind: "share"; percent: number }
  | { kind: "show" };

/** The window's answer to a `side` change: the side it hides for lack of room,
 *  and how each side shows its files (with one side, both are that side's). */
export interface SideAnswer {
  hidden: PaneSide | null;
  views: Record<PaneSide, ViewMode>;
}

export type CoreRequest =
  | { cmd: "status" }
  | { cmd: "project.list" }
  /** `links`: to GitHub, got before the project is made. `account`: the only gh account to try. */
  | { cmd: "project.add"; paths: string[]; links?: string[]; account?: string; name?: string; open: boolean; background: boolean }
  | { cmd: "project.open"; project: string; background: boolean }
  | { cmd: "project.close"; project: string }
  | { cmd: "project.rename"; project: string; name: string }
  | { cmd: "project.remove"; project: string }
  | { cmd: "folder.add"; project: string; path: string }
  | { cmd: "folder.get"; project: string; link: string; account?: string }
  | { cmd: "folder.remove"; project: string; path: string }
  | { cmd: "file.list"; project: string }
  /** `group`: a name, number or id; that group is shown first. */
  | { cmd: "file.open"; path: string; target: OpenTarget; background: boolean; group?: string }
  /** `folder`: a folder's path, or its name in the sidebar. */
  | { cmd: "file.show"; path: string }
  | { cmd: "file.text"; path: string }
  | { cmd: "file.headings"; path: string }
  | { cmd: "file.star"; path: string; starred: boolean }
  | { cmd: "file.starred"; project: string }
  | { cmd: "file.recent"; project: string; clear: boolean }
  | { cmd: "file.finder"; path: string }
  | { cmd: "file.editor"; path: string }
  | { cmd: "file.link"; path: string; open: boolean }
  | { cmd: "project.show"; project: string }
  | { cmd: "folder.list"; project: string }
  /** An empty name goes back to the folder's own name. */
  | { cmd: "folder.rename"; project: string; path: string; name: string }
  | { cmd: "folder.rescan"; project: string }
  /** Opens or closes a folder's row in the sidebar; `path` can be a folder inside it. */
  | { cmd: "folder.expand"; project: string; path: string; open: boolean }
  | { cmd: "window.list" }
  | { cmd: "window.reload"; project: string }
  | { cmd: "window.devtools"; project: string }
  | { cmd: "window.projects"; background: boolean }
  | { cmd: "window.help"; project: string; topic?: string; background: boolean }
  | { cmd: "window.settings"; project: string; section?: string; background: boolean }
  | { cmd: "app.data-folder"; show: boolean }
  | { cmd: "app.quit" }
  | { cmd: "app.start" }
  /** Every palette entry of the project's window. */
  | { cmd: "commands"; project: string }
  /** `choices`: list what it accepts after `values`, without running it. */
  | { cmd: "run"; project: string; id: string; values: string[]; choices: boolean; confirmed: boolean }
  | { cmd: "side.show"; project: string }
  | { cmd: "side.change"; project: string; action: SideAction };

export type CoreWindowRequest =
  /** Every entry of the command palette. */
  | { ask: "commands" }
  /** Runs one. Each value answers the next list or line it opens, in order. */
  | { ask: "run"; id: string; values: string[]; confirmed: boolean }
  /** What the entry asks for after `values`. */
  | { ask: "choices"; id: string; values: string[] }
  /** Opens help or settings over the window. Unknown topics and sections are
   *  an error that lists the known ones. */
  | { ask: "show"; page: "help" | "settings"; part?: string }
  /** Marks a file the window shows, so its sidebar follows. */
  | { ask: "star"; file: FileAddress; starred: boolean }
  | { ask: "recent.clear" }
  /** Null goes back to the folder's own name. */
  | { ask: "folder.label"; folderId: string; label: string | null }
  /** Opens or closes a folder's row; "" is the folder of the project itself. */
  | { ask: "folder.expand"; folderId: string; dir: string; open: boolean }
  /** Changes side by side; answered once the session is saved. */
  | { ask: "side"; action: SideAction };

/** One pane, as `side show` reports it. */
export interface PaneInfo {
  tabs: string[];
  /** Its shown tab's path. */
  active: string | null;
  /** How it shows its files: rendered, raw or github. Null when not known
   *  (one side, or a closed window of an older session). */
  view: ViewMode | null;
}

/** Side by side in a project's window. */
export interface SideInfo {
  project: string;
  /** Two panes, or one. */
  split: boolean;
  /** Where the active pane is: keys and commands act on it. */
  active: PaneSide;
  /** The left pane's share of the width, in percent. */
  leftShare: number;
  left: PaneInfo;
  /** Null while one pane shows. */
  right: PaneInfo | null;
  /** The side not shown because the window has no room for both; null when
   *  both show, or the window is closed. */
  hidden: PaneSide | null;
  /** Scrolling one side scrolls the other. */
  together: boolean;
}

/** One palette entry, as `commands` lists it. */
export interface PaletteEntry {
  id: string;
  title: string;
  /** Its heading in the palette. */
  group: string;
  /** As shown, "⌘⇧P". */
  keys: string[];
  /** It can run right now (a file is open, and so on). */
  available: boolean;
  /** It opens a list or a line to fill in, so `run` needs a VALUE. */
  wantsValue: boolean;
  /** False for keys that are not shown in the palette. */
  listed: boolean;
}

/** What an entry asks for next. */
export type EntryChoices =
  | { kind: "list"; prompt: string; choices: { value: string; title: string; detail: string | null; mark: string | null }[] }
  | { kind: "text"; prompt: string; value: string }
  /** It needs nothing more: `run` with these values runs it. */
  | { kind: "none" };

export interface RunResult {
  id: string;
  title: string;
  /** What the window said about it ("Copied the path."), if anything. */
  message: string | null;
  /** The entry closed the window (close, remove project). */
  windowClosed: boolean;
}

import type { FileAddress, PaneSide } from "../contract";

/**
 * What `view set` can change, with the values each one takes. Zoom takes a
 * percent and the sidebar's width a number of points; the app checks the range.
 */
export const VIEW_VALUES = {
  mode: ["rendered", "raw", "github"],
  sidebar: ["on", "off"],
  contents: ["on", "off"],
  tasks: ["on", "off"],
  notes: ["on", "off"],
  history: ["on", "off"],
  reading: ["on", "off"],
  bars: ["on", "off"],
  breadcrumbs: ["on", "off"],
  folders: ["expanded", "collapsed"],
  "starred-list": ["on", "off"],
  "recent-list": ["on", "off"],
  "sidebar-width": null,
  "full-screen": ["on", "off"],
  zoom: null,
} as const satisfies Record<string, readonly string[] | null>;

export type ViewName = keyof typeof VIEW_VALUES;

/** Where `view scroll` takes a side: a line of the file, a heading, or by the view. */
export type ScrollTo =
  | { kind: "line"; line: number }
  | { kind: "heading"; heading: string }
  | { kind: "top" | "bottom" | "page-up" | "page-down" };
export const SCROLL_WORDS = ["top", "bottom", "page-up", "page-down"] as const;

/** View, settings, notes, revisions and tasks. `path` is a file's absolute path. */
export type ContentRequest =
  /** `other`: the side that is not the active one. */
  | { cmd: "view.show"; project: string; other?: boolean }
  | { cmd: "view.set"; project: string; name: ViewName; value: string }
  | { cmd: "view.scroll"; project: string; other?: boolean; to: ScrollTo }
  /** With `project`: as that project shows them, its own values included. */
  | { cmd: "settings.list"; project?: string }
  | { cmd: "settings.get"; name: string; project?: string }
  /** With `project`: the project keeps this value for itself. */
  | { cmd: "settings.set"; name: string; value: string; project?: string }
  /** Without a name: every setting. With `project`: its own values go. */
  | { cmd: "settings.reset"; name?: string; project?: string }
  | { cmd: "note.list"; path: string }
  | { cmd: "note.add"; path: string; line: number; text: string }
  /** `note` is its number in the list, from 1. */
  | { cmd: "note.edit"; path: string; note: number; text: string }
  | { cmd: "note.remove"; path: string; note: number }
  | { cmd: "note.clear"; path: string }
  | { cmd: "note.export"; path: string }
  | { cmd: "revision.on"; path: string }
  | { cmd: "revision.off"; path: string }
  | { cmd: "revision.save"; path: string }
  | { cmd: "revision.list"; path: string }
  /** `revision` is a revision's number (from 1) or "current". */
  | { cmd: "revision.show"; path: string; revision: string }
  | { cmd: "revision.diff"; path: string; from?: string; to?: string }
  | { cmd: "revision.view"; path: string; revision: string }
  | { cmd: "revision.restore-view"; path: string }
  | { cmd: "revision.remove"; path: string; revision: string }
  | { cmd: "revision.clear"; path: string }
  /** `project` is left out when `file` names the file. */
  | { cmd: "tasks"; project?: string; file?: string; filter?: string; sort?: string }
  | { cmd: "fold.list"; path: string }
  /** `sections` are numbers from fold list or heading texts; none means all. */
  | { cmd: "fold.close"; path: string; sections: string[] }
  | { cmd: "fold.open"; path: string; sections: string[] };

/** What a note command does in the window, which holds the notes. */
export type NoteAction =
  | { do: "list" }
  | { do: "add"; line: number; text: string }
  | { do: "edit"; note: number; text: string }
  | { do: "remove"; note: number }
  | { do: "clear" }
  | { do: "export" };

/** What a fold command does in the window, which draws the sections. */
export type FoldAction = { do: "list" } | { do: "close" | "open"; sections: string[] };

export type ContentWindowRequest =
  /** What the window shows, apart from zoom and full screen. */
  | { ask: "view.show"; other?: boolean }
  /** Answers once the scroll has ended. */
  | { ask: "view.scroll"; other?: boolean; to: ScrollTo }
  | { ask: "view.set"; name: Exclude<ViewName, "zoom" | "full-screen">; value: string }
  | { ask: "note"; file: FileAddress; action: NoteAction }
  | { ask: "fold"; file: FileAddress; action: FoldAction }
  /** The stored revisions of this file changed; read them again if it is shown. */
  | { ask: "revision.reload"; file: FileAddress }
  /** Show a stored revision (by its stored id) in place of the text, or the text again (null). */
  | { ask: "revision.view"; file: FileAddress; revision: string | null };

/** The window's part of `view show`. */
export interface WindowView {
  file: FileAddress | null;
  mode: "rendered" | "raw" | "github";
  sidebar: boolean;
  contents: boolean;
  tasks: boolean;
  notes: boolean;
  /** The revision history panel. */
  history: boolean;
  reading: boolean;
  /** False when "Hide all bars" is on. */
  bars: boolean;
  /** The line above the document; a setting shared by every window. */
  breadcrumbs: boolean;
  folders: "expanded" | "collapsed" | "mixed";
  /** The Starred and Recent lists of the sidebar are open. */
  starredList: boolean;
  recentList: boolean;
  /** In points. */
  sidebarWidth: number;
  /** The side this is about: the active one, or the other when asked. */
  side: PaneSide;
  /** First and last line of the file in sight, as lines on disk, when the
   *  window can tell (rendered and raw views). Given once the view has stopped
   *  scrolling. */
  line: number | null;
  lastLine: number | null;
  /** Number of the old revision shown in place of the text, if any. */
  revision: number | null;
  /** The file is still being read: only its first part is in the page (a
   *  long file, opened a moment ago), or the version shown is the one before
   *  a change on disk. Lines in sight and lookups wait for it. */
  loading: boolean;
}

/** One note, as the command line shows it. */
export interface NoteInfo {
  /** Its place in the list, from 1. */
  number: number;
  /** First and last line of the file it is about; null when it has none. */
  line: number | null;
  lineEnd: number | null;
  heading: string;
  quote: string;
  text: string;
}

/** A section that can be folded, as the command line shows it. */
export interface FoldInfo {
  /** Its place among the sections, from 1. */
  number: number;
  /** 1 for "#", 2 for "##" and so on. */
  level: number;
  heading: string;
  folded: boolean;
}

/**
 * `filemark ui`: the window as text, and hands to use it. The command line asks
 * main; main sends the real mouse and keys (main/ui/input.ts) and asks the page
 * what is there and what changed (renderer/src/ui).
 */

/** The parts of a window, in the order a snapshot lists them. */
export const UI_REGIONS = {
  front: "what lies over the window: dialogs, menus, the palette, popups",
  messages: "messages at the bottom of the window",
  top: "the bar at the top",
  sidebar: "the sidebar with the files",
  search: "the search panel",
  tabs: "the tabs of both sides",
  document: "the shown file, page or editor, both sides",
  panel: "the tasks, notes and revisions panels",
  page: "everything else (the whole start window)",
} as const;
export type UiRegion = keyof typeof UI_REGIONS;

/** Which window: an id from `ui windows`, or a project. Both left out: the ref's
 *  own window, else the project of `cwd` when its window is open, else the one
 *  used last. */
export interface UiWhich {
  window?: number;
  project?: string;
  cwd: string;
}

export interface UiShow {
  region?: UiRegion;
  /** Only this element and what is in it. */
  ref?: string;
  /** Only lines with this text. */
  text?: string;
  /** Only what is in sight now. */
  visible?: boolean;
  /** Also the buttons that are drawn only while the mouse is over their row. */
  hover?: boolean;
  skip: number;
  limit: number;
}

export type UiButton = "left" | "right" | "middle";
export type UiPlace = "on" | "before" | "after";
export const SCROLL_TO = ["up", "down", "left", "right", "top", "bottom", "here"] as const;
export type ScrollTo = (typeof SCROLL_TO)[number];

export type UiRequest =
  | { cmd: "ui.windows" }
  | ({ cmd: "ui.state" } & UiWhich)
  | ({ cmd: "ui.snapshot" } & UiWhich & UiShow)
  | ({ cmd: "ui.click"; ref: string; count: 1 | 2; button: UiButton; keys: string[]; line?: number; column?: number; yes: boolean } & UiWhich)
  | ({ cmd: "ui.hover"; ref: string } & UiWhich)
  | ({ cmd: "ui.type"; ref: string; text: string; where: "replace" | "end" | "cursor"; submit: boolean; yes: boolean } & UiWhich)
  | ({ cmd: "ui.select"; ref: string; value: string; yes: boolean } & UiWhich)
  | ({ cmd: "ui.press"; keys: string[]; ref?: string; yes: boolean } & UiWhich)
  | ({ cmd: "ui.scroll"; to: ScrollTo; ref?: string; pages: number } & UiWhich)
  | ({ cmd: "ui.drag"; ref: string; onto: string; place: UiPlace; yes: boolean } & UiWhich)
  | ({ cmd: "ui.wait"; text?: string; ref?: string; gone: boolean; seconds: number } & UiWhich)
  | ({ cmd: "ui.screenshot"; path: string; force: boolean; ref?: string } & UiWhich);

/** `next` is the number the next new ref gets. Main hands it out, so a ref is
 *  never used twice, not in another window and not after a reload. */
interface Numbered {
  prefix: string;
  next: number;
}

/** What the page must find out before main sends the mouse there. */
export type UiAim = { ref: string; line?: number; column?: number; place?: UiPlace; /** The click must land on it. */ guard: boolean };

export type UiWindowRequest =
  | ({ ask: "ui.snapshot" } & UiShow & Numbered)
  | ({ ask: "ui.state" } & Numbered)
  /** Before an action: remembers what the page shows and answers the page's own Mac dialogs. */
  | ({ ask: "ui.begin"; yes: boolean } & Numbered)
  | ({ ask: "ui.aim" } & UiAim)
  | { ask: "ui.focus"; ref?: string; then: "nothing" | "replace" | "end" | "cursor" }
  | { ask: "ui.fill"; ref: string; text: string; where: "replace" | "end" | "cursor" }
  | { ask: "ui.typed"; ref: string }
  | { ask: "ui.select"; ref: string; value: string }
  | { ask: "ui.scroll"; to: ScrollTo; ref?: string; pages: number }
  /** Whether the page used the last key itself. */
  | { ask: "ui.key-used" }
  /** After an action: waits until the page is quiet and says what changed. */
  | ({ ask: "ui.finish" } & Numbered)
  | { ask: "ui.look"; text?: string; ref?: string }
  | { ask: "ui.box"; ref: string };

/** Answers of the page. */
export interface PageSnapshot {
  lines: string[];
  /** Lines before the filter's skip and limit. */
  total: number;
  /** Buttons left out because they show only under the mouse. */
  underMouse: number;
  /** A dialog lies over the rest, which was left out. */
  behind: UiRegion[];
  /** How many lines each region has. */
  regions: Partial<Record<UiRegion, number>>;
  next: number;
}

export interface PageAim {
  x: number;
  y: number;
  label: string;
}

export interface PageFinish {
  /** The click reached another element than aimed at; it was stopped. */
  missed: string | null;
  changes: string[];
  /** Changes left out of `changes`. */
  more: number;
  /** Questions the app asked in a Mac dialog, and the answer they got. */
  questions: { text: string; answer: "OK" | "Cancel" }[];
  copied: string[];
  /** Things that would take over the screen, not done. */
  held: string[];
  errors: string[];
  next: number;
}

export interface PageState {
  title: string;
  dialogs: string[];
  messages: string[];
  focus: string | null;
  /** The theme that shows: light, dark, or a named one. */
  theme: string;
  size: { width: number; height: number };
  regions: UiRegion[];
  /** A file the window shows is still being read (see WindowView.loading). */
  loading: boolean;
  next: number;
}

/** Answers to the command line. */
export interface UiWindowInfo {
  id: number;
  /** null: the start window. */
  project: string | null;
  title: string;
}

export interface UiSnapshot {
  window: UiWindowInfo;
  lines: string[];
  total: number;
  underMouse: number;
  skip: number;
  behind: UiRegion[];
  regions: Partial<Record<UiRegion, number>>;
}

export interface UiActed {
  window: UiWindowInfo;
  /** What was hit, as its line in a snapshot. */
  hit: string | null;
  changes: string[];
  more: number;
  questions: { text: string; answer: "OK" | "Cancel" }[];
  copied: string[];
  held: string[];
  errors: string[];
  /** Windows the action opened or closed. */
  opened: UiWindowInfo[];
  closed: UiWindowInfo[];
  /** The field's or editor's text after typing, cut when long. */
  value?: string;
  /** Where a scroll ended. */
  scroll?: string;
}

import { create } from "zustand";
import type { SectionId } from "@/options/OptionsApp";
import type { ShortcutId } from "@/app/settings";
import { useShellUi } from "@/app/shellUi";
import type { Project } from "../../shared/contract";
import type { GuideId } from "../../shared/guideNames";
import type { Page } from "./palette";

export const HELP_TOPICS = ["guides", "features", "shortcuts", "cli", "markdown", "new", "about", "tips"] as const;
export type HelpTopic = (typeof HELP_TOPICS)[number];

/** What lies over the window. One at a time. */
export type Overlay =
  /** Without a page it shows the commands. */
  | { kind: "palette"; page?: Page }
  | { kind: "new-project"; link?: string }
  /** Add a folder from GitHub, with the link already filled in. */
  | { kind: "github"; link?: string };

/** Settings, Help and the other pages: tabs in a project window, see pages.tsx. */
export type PageRequest =
  /** With a shortcut, Settings shows that key ready to take a new one. */
  | { kind: "settings"; section?: SectionId; shortcut?: ShortcutId }
  /** The topic "shortcuts" is a page of its own. */
  | { kind: "help"; topic?: HelpTopic }
  /** What waits for the user, in every project. */
  | { kind: "needs" }
  | { kind: "check" }
  /** A how-to guide, each in a tab of its own. */
  | { kind: "guide"; name: GuideId; heading?: string };

const PAGE_KINDS: readonly string[] = ["settings", "help", "needs", "check", "guide"] satisfies PageRequest["kind"][];

const isPageRequest = (shown: Overlay | PageRequest): shown is PageRequest => PAGE_KINDS.includes(shown.kind);

let openPage: (request: PageRequest) => void = () => {};

/** pages.tsx opens pages where they go. */
export function handlePages(open: (request: PageRequest) => void): void {
  openPage = open;
}

interface WindowState {
  project: Project | null;
  /** Goes up when any project was added, renamed, removed, opened or closed. */
  projectsRev: number;
  overlay: Overlay | null;
  /** The latest message, for those who watch what a command said. */
  notice: string | null;
  /** Every message still on screen, oldest first: a later one never hides an earlier one. */
  notices: Notice[];
  /** Shows a popup, or opens a page. */
  show(shown: Overlay | PageRequest): void;
  closeOverlay(): void;
  /** A short message at the bottom of the window. */
  notify(text: string): void;
  /** Without an id, closes them all. */
  dismissNotice(id?: number): void;
}

export interface Notice {
  id: number;
  text: string;
}

const NOTICE_MS = 6000;
let lastNotice = 0;

/** State of this window that the extension's shell doesn't know about. */
export const useWindow = create<WindowState>((set) => ({
  project: null,
  projectsRev: 0,
  overlay: null,
  notice: null,
  notices: [],
  show(shown) {
    useShellUi.setState({ searchOpen: false });
    if (!isPageRequest(shown)) return set({ overlay: shown });
    set({ overlay: null });
    openPage(shown);
  },
  closeOverlay: () => set({ overlay: null }),
  notify(notice) {
    const id = ++lastNotice;
    // The same words again move to the end instead of showing twice.
    set((s) => ({ notice, notices: [...s.notices.filter((n) => n.text !== notice), { id, text: notice }] }));
    window.setTimeout(() => useWindow.getState().dismissNotice(id), NOTICE_MS);
  },
  dismissNotice: (id) =>
    set((s) => {
      const notices = id === undefined ? [] : s.notices.filter((n) => n.id !== id);
      // `notice` changes only on a new message, so a watcher never takes an old one for new.
      return { notices, notice: notices.length ? s.notice : null };
    }),
}));

useShellUi.subscribe((now, before) => {
  if (now.searchOpen && !before.searchOpen) useWindow.setState({ overlay: null });
});

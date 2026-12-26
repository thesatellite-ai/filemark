import { create } from "zustand";
import type { SectionId } from "@/options/OptionsApp";
import { useShellUi } from "@/app/shellUi";
import type { Project } from "../../shared/contract";
import type { Page } from "./palette";

export type HelpTopic = "shortcuts" | "tips" | "cli" | "markdown" | "about";

/** What lies over the window. One at a time. */
export type Overlay =
  /** Without a page it shows the commands. */
  | { kind: "palette"; page?: Page }
  | { kind: "new-project" }
  | { kind: "settings"; section?: SectionId }
  | { kind: "help"; topic?: HelpTopic };

interface WindowState {
  project: Project | null;
  /** Goes up when any project was added, renamed, removed, opened or closed. */
  projectsRev: number;
  overlay: Overlay | null;
  notice: string | null;
  show(overlay: Overlay): void;
  closeOverlay(): void;
  /** A short message at the bottom of the window. */
  notify(text: string): void;
  dismissNotice(): void;
}

const NOTICE_MS = 6000;
let noticeTimer = 0;

/** State of this window that the extension's shell doesn't know about. */
export const useWindow = create<WindowState>((set) => ({
  project: null,
  projectsRev: 0,
  overlay: null,
  notice: null,
  show(overlay) {
    useShellUi.setState({ searchOpen: false });
    set({ overlay });
  },
  closeOverlay: () => set({ overlay: null }),
  notify(notice) {
    window.clearTimeout(noticeTimer);
    noticeTimer = window.setTimeout(() => set({ notice: null }), NOTICE_MS);
    set({ notice });
  },
  dismissNotice: () => set({ notice: null }),
}));

useShellUi.subscribe((now, before) => {
  if (now.searchOpen && !before.searchOpen) useWindow.setState({ overlay: null });
});

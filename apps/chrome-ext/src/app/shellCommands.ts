import {
  getShortcutCode,
  isShortcutEnabled,
  matchShortcut,
  type Settings,
  type ShortcutId,
} from "./settings";
import { useShellUi } from "./shellUi";
import { activeView, useLibrary } from "./store";

/** The keys of a command. */
export interface KeyBinding {
  /** The key comes from the user's shortcut settings. */
  shortcut?: ShortcutId;
  /** Fixed keys, written the way the settings write them. */
  codes?: string[];
}

/** Something the shell does on a key press. */
export interface KeyCommand extends KeyBinding {
  /** Also works while the cursor is in a text field. */
  whileTyping?: boolean;
  /** False = the key does nothing right now. */
  when?(): boolean;
  run(e?: KeyboardEvent): void;
}

const lib = useLibrary.getState;
const hasFile = () => lib().activeFileId !== null;

/**
 * Every shortcut of the shell, in the order they are tried. The keys match by
 * physical position (`e.code`), so they work on any keyboard layout.
 *
 * Chrome reserves every Ctrl/⌘/Alt tab-management combination, so tab
 * navigation is on bare keys, which are off while the user types.
 */
export const SHELL_COMMANDS = {
  nextTab: { shortcut: "nextTab", run: () => lib().nextTab() },
  prevTab: { shortcut: "prevTab", run: () => lib().prevTab() },
  closeTab: {
    shortcut: "closeTab",
    when: hasFile,
    run: () => void lib().closeTab(lib().activeFileId!),
  },
  jumpToTab: {
    shortcut: "jumpToTab",
    run(e) {
      const { openTabs, activeFileId, setActive } = lib();
      const target = openTabs[Number(e?.code.slice(5)) - 1];
      if (target && target !== activeFileId) void setActive(target);
    },
  },
  search: {
    shortcut: "search",
    whileTyping: true,
    run: () => useShellUi.setState((s) => ({ searchOpen: !s.searchOpen })),
  },
  toggleSidebar: {
    shortcut: "toggleSidebar",
    whileTyping: true,
    run: () => lib().toggleSidebar(),
  },
  toggleTasks: {
    codes: ["Mod+KeyT"],
    whileTyping: true,
    run: () => lib().toggleTasksPanel(),
  },
  toggleToc: { shortcut: "toggleToc", run: () => lib().toggleToc() },
  // Before fullscreen: a plain "F" also matches Shift+F.
  toggleReadingMode: {
    shortcut: "toggleReadingMode",
    run: () => lib().toggleReadingMode(),
  },
  toggleFullscreen: {
    shortcut: "toggleFullscreen",
    run: () => lib().toggleFullscreen(),
  },
  toggleRaw: {
    shortcut: "toggleRaw",
    when: hasFile,
    run: () => lib().setViewMode(activeView(lib()) === "raw" ? "rendered" : "raw"),
  },
  focusFilter: {
    shortcut: "focusFilter",
    // The first visible folder filter.
    run: () =>
      document
        .querySelector<HTMLInputElement>('aside input[placeholder*="Filter"]')
        ?.focus(),
  },
} satisfies Record<string, KeyCommand>;

/** `jumpToTab` is a range of keys, so it has no single code. */
export const isTabDigit = (e: KeyboardEvent): boolean =>
  !e.metaKey && !e.ctrlKey && !e.altKey && /^Digit[1-9]$/.test(e.code);

/** The keys that run a command now. Empty when the user turned it off. */
export function codesOf(command: KeyBinding, settings: Settings): string[] {
  const { shortcut, codes = [] } = command;
  const own =
    shortcut && isShortcutEnabled(settings, shortcut)
      ? getShortcutCode(settings, shortcut)
      : null;
  return own ? [own, ...codes] : codes;
}

export function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;
}

/** Runs the shell command for a key press, if there is one. */
export function runShellKey(e: KeyboardEvent, settings: Settings): void {
  const typing = isTyping(e);
  for (const command of Object.values(SHELL_COMMANDS) as KeyCommand[]) {
    if (typing && !command.whileTyping) continue;
    const hit =
      command.shortcut === "jumpToTab"
        ? isTabDigit(e) && isShortcutEnabled(settings, "jumpToTab")
        : codesOf(command, settings).some((code) => matchShortcut(e, code));
    if (!hit || (command.when && !command.when())) continue;
    e.preventDefault();
    command.run(e);
    return;
  }
}

import { create } from "zustand";
import { getHost } from "./host";
import type { SiteRule } from "@/lib/siteRules";

/**
 * User-configurable settings surfaced on the options page. Persisted via
 * `chrome.storage.sync` when available (syncs across Chrome profiles and
 * survives a reinstall), falling back to IndexedDB otherwise.
 */

export type ShortcutId =
  | "search"
  | "toggleSidebar"
  | "toggleToc"
  | "toggleFullscreen"
  | "toggleReadingMode"
  | "toggleRaw"
  | "focusFilter"
  | "nextTab"
  | "prevTab"
  | "closeTab"
  | "jumpToTab"
  | "groupKeysCtrl"
  | "groupKeysAltCmd";

export const ALL_SHORTCUTS: Array<{
  id: ShortcutId;
  label: string;
  chord: string;
  description: string;
  /** Default `KeyboardEvent.code` — physical key position, layout-
   *  independent. Used by handlers + remap UI. `null` = special-case
   *  handler (jumpToTab matches the Digit1–Digit9 range, not a single
   *  code). Modifier combos use a "Mod+<code>" string. */
  defaultCode: string | null;
  /** Shown only where the host describes it in `text.shortcuts`: the
   *  extension has no tab groups. */
  hostOnly?: true;
}> = [
  { id: "search", label: "Search", chord: "⌘K", defaultCode: "Mod+KeyK", description: "Open search palette" },
  { id: "toggleSidebar", label: "Toggle sidebar", chord: "⌘B", defaultCode: "Mod+KeyB", description: "Show / hide the library sidebar" },
  { id: "toggleToc", label: "Toggle table of contents", chord: "\\", defaultCode: "Backslash", description: "Show / hide the right TOC" },
  { id: "toggleFullscreen", label: "Fullscreen viewer", chord: "F", defaultCode: "KeyF", description: "Maximize the viewer; hides topbar and sidebar" },
  { id: "toggleReadingMode", label: "Reading mode", chord: "⇧F", defaultCode: "Shift+KeyF", description: "Distraction-free reading; keeps topbar + tabs, hides sidebar + tasks panel" },
  { id: "toggleRaw", label: "Toggle rendered / raw", chord: "R", defaultCode: "KeyR", description: "Switch the active file between its rendered view and syntax-highlighted source" },
  { id: "nextTab", label: "Next tab", chord: "]", defaultCode: "BracketRight", description: "Activate the next tab. Plain key — Chrome reserves every Ctrl/⌘ tab shortcut." },
  { id: "prevTab", label: "Previous tab", chord: "[", defaultCode: "BracketLeft", description: "Activate the previous tab." },
  { id: "closeTab", label: "Close tab", chord: "X", defaultCode: "KeyX", description: "Close the active tab. Plain key — ⌘W closes the Chrome tab, not ours." },
  { id: "jumpToTab", label: "Jump to tab 1–9", chord: "1…9", defaultCode: null, description: "Activate the tab at that position. Bare digit keys — modifier combos conflict with Chrome." },
  { id: "focusFilter", label: "Focus filter", chord: "/", defaultCode: "Slash", description: "Focus the first visible folder filter" },
  { id: "groupKeysCtrl", label: "Go to tab group 1–9", chord: "⌃1…⌃9", defaultCode: null, hostOnly: true, description: "Show the tab group at that number." },
  { id: "groupKeysAltCmd", label: "Go to tab group 1–9 (second keys)", chord: "⌥⌘1…⌥⌘9", defaultCode: null, hostOnly: true, description: "Show the tab group at that number." },
];

/** The shortcuts this host has. */
export const shortcutsHere = (): typeof ALL_SHORTCUTS =>
  ALL_SHORTCUTS.filter((s) => !s.hostOnly || getHost().text.shortcuts?.[s.id] !== undefined);

export const ALL_FORMATS = [
  "md",
  "mdx",
  "json",
  "jsonc",
  "csv",
  "tsv",
  "sql",
  "prisma",
  "dbml",
] as const;
export type FormatId = (typeof ALL_FORMATS)[number];

export const JSON_THEMES = [
  // Follows the app theme: classic colours in light, GitHub dark in dark.
  "auto",
  "classic",
  "githubDark",
  "githubLight",
  "nord",
  "vscode",
  "basic",
  "dark",
  "light",
  "monokai",
  "gruvbox",
] as const;
export type JsonThemeId = (typeof JSON_THEMES)[number];

export interface Settings {
  /** Sidebar file-tree preferences. */
  sidebar: {
    /** Group folders before files (macOS Finder "keep folders on top"). When
     *  off, folders + files are interleaved, sorted by name. */
    foldersFirst: boolean;
    /** One click shows a file in a preview tab that the next click reuses.
     *  Only where the host has preview tabs (the desktop app). */
    previewTabs: boolean;
    /** The tree opens to the shown file and marks it. Desktop app only. */
    followFile: boolean;
    /** Asks before files go to the Trash. Only where the host can delete (the desktop app). */
    askBeforeTrash: boolean;
    /** A tab closes when its file is deleted on disk; one with unsaved text
     *  stays. Only where the host watches the disk (the desktop app). */
    closeDeletedTabs: boolean;
  };
  /** The line above the document: folder › directory › file › heading.
   *  Only where the host draws it (the desktop app). */
  breadcrumbs: boolean;
  /** Which file extensions the viewer will render. Disabling an extension
   *  makes the content script ignore it (so Chrome's default viewer takes
   *  over) and drops of that type are skipped. */
  formats: Record<FormatId, boolean>;

  /** JSON viewer customization mapping directly to react-json-view props. */
  json: {
    theme: JsonThemeId;
    /** Initial collapse depth. `false` = expand all. */
    collapsedDepth: number | false;
    displayDataTypes: boolean;
    displayObjectSize: boolean;
    enableClipboard: boolean;
    shortenTextAfterLength: number;
    /** Hide array element index keys (the `0:` `1:` … labels). Off = shown. */
    hideArrayIndices: boolean;
    /** Bare view — hide the viewer toolbar + frame, render just the tree. */
    bareView: boolean;
    /** Indentation space count. Applied when re-serializing JSON (e.g. copy). */
    indent: number;
  };

  /** Shortcut id → enabled. Missing = enabled (default). */
  shortcuts: Partial<Record<ShortcutId, boolean>>;

  /** Per-shortcut user override of the physical key code. Missing entry =
   *  use `defaultCode` from `ALL_SHORTCUTS`. Lets users on non-US layouts
   *  (Turkish, AZERTY, Dvorak, …) rebind shortcuts whose default chord
   *  would require an awkward AltGr combo on their keyboard. Value shape
   *  matches `defaultCode`: `"KeyX"` for bare keys, `"Mod+KeyK"` when the
   *  combo includes ⌘/Ctrl. */
  shortcutBindings: Partial<Record<ShortcutId, string>>;

  /** Disable every keyboard shortcut at once. */
  allShortcutsDisabled: boolean;

  /** Per-site activation rules (skip/allow overlay). `exclude` = don't run on
   *  match; `include` = run on match (carve-out from a broader exclude).
   *  include wins over exclude; rules never override the ext/content-type
   *  eligibility check. See lib/siteRules.ts + docsi/SITE_RULES_PLAN.md. */
  siteRules: SiteRule[];

  /** True once a stored JSON theme "classic" was moved to "auto" (see
   *  mergeSettings). Saved with the settings, so it happens only once. */
  jsonThemeMoved: boolean;

  /** The text editor. Only where the host has one (the desktop app). */
  editor: EditorSettings;

  /** Folders from GitHub. Only where the host can get them (the desktop app). */
  github: GithubSettings;
}

export interface GithubSettings {
  /** Brings a project's folders from GitHub up to date when it opens. */
  autoUpdate: boolean;
  /** Which account reads an owner's repositories: "acme=work, garden=home". */
  accounts: string;
  /** Hosts allowed next to github.com: "git.example.com, code.example.org". */
  hosts: string;
}

/** When the editor saves by itself: never, after a pause in typing, or on leaving the file. */
export const AUTO_SAVE = ["off", "pause", "leave"] as const;
/** Which spaces and tabs the editor draws as dots and arrows. */
export const WHITESPACE = ["none", "selection", "all"] as const;

export interface EditorSettings {
  fontSize: number;
  wordWrap: boolean;
  minimap: boolean;
  whitespace: (typeof WHITESPACE)[number];
  /** Used where the file itself does not show how far it indents. */
  tabSize: number;
  autoSave: (typeof AUTO_SAVE)[number];
  /** The pause, for `autoSave` "pause". */
  autoSaveMs: number;
}

export const EDITOR_RANGES = {
  fontSize: { min: 9, max: 32, step: 1 },
  tabSize: { min: 1, max: 8, step: 1 },
  autoSaveMs: { min: 200, max: 10000, step: 100 },
};

export const DEFAULT_SETTINGS: Settings = {
  sidebar: {
    foldersFirst: true,
    previewTabs: true,
    followFile: true,
    askBeforeTrash: true,
    closeDeletedTabs: true,
  },
  breadcrumbs: true,
  formats: {
    md: true,
    mdx: true,
    json: true,
    jsonc: true,
    csv: true,
    tsv: true,
    sql: true,
    prisma: true,
    dbml: true,
  },
  json: {
    // Defaults tuned for a clean, browser-native JSON view: colours that
    // follow the app theme ("classic", Chrome DevTools, in light), no
    // data-type/size/clipboard chrome, array indices hidden, and bare
    // (chrome-less) layout.
    theme: "auto",
    collapsedDepth: 2,
    displayDataTypes: false,
    displayObjectSize: false,
    enableClipboard: false,
    // 0 = never truncate long strings (show them in full, like the browser's
    // native JSON view). Users can cap it via the "Shorten strings after" slider.
    shortenTextAfterLength: 0,
    hideArrayIndices: true,
    bareView: true,
    indent: 2,
  },
  shortcuts: {},
  shortcutBindings: {},
  allShortcutsDisabled: false,
  siteRules: [],
  jsonThemeMoved: true,
  editor: { fontSize: 13, wordWrap: true, minimap: false, whitespace: "selection", tabSize: 2, autoSave: "off", autoSaveMs: 1000 },
  github: { autoUpdate: true, accounts: "", hosts: "" },
};

interface SettingsStore {
  settings: Settings;
  hydrated: boolean;
  hydrate(): Promise<void>;
  patch(delta: Partial<Settings>): Promise<void>;
  patchJson(delta: Partial<Settings["json"]>): Promise<void>;
  setFormat(format: FormatId, enabled: boolean): Promise<void>;
  setShortcut(id: ShortcutId, enabled: boolean): Promise<void>;
  setShortcutBinding(id: ShortcutId, code: string | null): Promise<void>;
  setAllShortcutsDisabled(disabled: boolean): Promise<void>;
  addSiteRule(rule: SiteRule): Promise<void>;
  removeSiteRule(id: string): Promise<void>;
  toggleSiteRule(id: string): Promise<void>;
  reset(): Promise<void>;
}

// Merge partial settings with defaults defensively — older stored shapes
// are upgraded transparently as new fields are added.
export function mergeSettings(stored: Partial<Settings> | null | undefined): Settings {
  const s = stored ?? {};
  return {
    sidebar: { ...DEFAULT_SETTINGS.sidebar, ...(s.sidebar ?? {}) },
    breadcrumbs: s.breadcrumbs ?? DEFAULT_SETTINGS.breadcrumbs,
    formats: { ...DEFAULT_SETTINGS.formats, ...(s.formats ?? {}) },
    json: withMovedJsonTheme(s),
    shortcuts: { ...(s.shortcuts ?? {}) },
    shortcutBindings: { ...(s.shortcutBindings ?? {}) },
    allShortcutsDisabled: s.allShortcutsDisabled ?? false,
    siteRules: Array.isArray(s.siteRules) ? s.siteRules : [],
    jsonThemeMoved: true,
    editor: { ...DEFAULT_SETTINGS.editor, ...(s.editor ?? {}) },
    github: { ...DEFAULT_SETTINGS.github, ...(s.github ?? {}) },
  };
}

/**
 * The JSON settings, with a one-time move of "classic" to "auto". Before
 * "auto" existed, "classic" was the default, and every change of any
 * setting saved the whole settings, so a stored "classic" can't be told
 * from one the user picked. It becomes "auto" (the same look in light) the
 * first time; `jsonThemeMoved` is then saved with the next change, so a
 * "classic" picked after that stays.
 */
function withMovedJsonTheme(s: Partial<Settings>): Settings["json"] {
  const json = { ...DEFAULT_SETTINGS.json, ...(s.json ?? {}) };
  if (!s.jsonThemeMoved && json.theme === "classic") json.theme = "auto";
  return json;
}

export const useSettings = create<SettingsStore>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  hydrated: false,

  async hydrate() {
    const stored = await getHost().settings.get();
    set({ settings: mergeSettings(stored), hydrated: true });

    getHost().settings.subscribe?.((next) => set({ settings: mergeSettings(next) }));
  },

  async patch(delta) {
    const next = { ...get().settings, ...delta };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async patchJson(delta) {
    const next = {
      ...get().settings,
      json: { ...get().settings.json, ...delta },
    };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async setFormat(format, enabled) {
    const next = {
      ...get().settings,
      formats: { ...get().settings.formats, [format]: enabled },
    };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async setShortcut(id, enabled) {
    const next = {
      ...get().settings,
      shortcuts: { ...get().settings.shortcuts, [id]: enabled },
    };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async setShortcutBinding(id, code) {
    const bindings = { ...get().settings.shortcutBindings };
    if (code === null || code === "") {
      delete bindings[id];
    } else {
      bindings[id] = code;
    }
    const next = { ...get().settings, shortcutBindings: bindings };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async setAllShortcutsDisabled(disabled) {
    const next = { ...get().settings, allShortcutsDisabled: disabled };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async addSiteRule(rule) {
    // De-dupe identical pattern+mode so repeated quick-toggles don't pile up.
    const existing = get().settings.siteRules.filter(
      (r) => !(r.pattern === rule.pattern && r.mode === rule.mode),
    );
    const next = { ...get().settings, siteRules: [...existing, rule] };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async removeSiteRule(id) {
    const next = {
      ...get().settings,
      siteRules: get().settings.siteRules.filter((r) => r.id !== id),
    };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  // Flip a rule's enabled flag in place — lets users temporarily disable a
  // rule (to test) without deleting and re-adding it. `enabled === false` is
  // the only "off" state; undefined/true both mean on.
  async toggleSiteRule(id) {
    const next = {
      ...get().settings,
      siteRules: get().settings.siteRules.map((r) =>
        r.id === id ? { ...r, enabled: r.enabled === false } : r,
      ),
    };
    set({ settings: next });
    await getHost().settings.set(next);
  },

  async reset() {
    set({ settings: { ...DEFAULT_SETTINGS } });
    await getHost().settings.set(DEFAULT_SETTINGS);
  },
}));

export function isShortcutEnabled(settings: Settings, id: ShortcutId): boolean {
  if (settings.allShortcutsDisabled) return false;
  return settings.shortcuts[id] !== false;
}

/**
 * Resolve the active key code for a shortcut: user override (if present)
 * else the catalog default. Returns `null` for special-case shortcuts
 * (`jumpToTab`) that match a range of keys, not a single one.
 *
 * Format: bare keys are the raw `KeyboardEvent.code` (`"KeyX"`,
 * `"BracketRight"`, `"Slash"`). Modifier-combined codes prefix `"Mod+"`,
 * meaning ⌘ on macOS or Ctrl elsewhere — e.g. `"Mod+KeyK"` — then `"Alt+"`
 * (⌥ Option) and `"Shift+"`, in that order: `"Mod+Alt+Shift+KeyK"`.
 */
export function getShortcutCode(
  settings: Settings,
  id: ShortcutId,
): string | null {
  const override = settings.shortcutBindings[id];
  if (override !== undefined) return override;
  const def = ALL_SHORTCUTS.find((s) => s.id === id);
  return def?.defaultCode ?? null;
}

/** Split `"Mod+Alt+Shift+KeyK"` (etc.) into `{ mod, alt, shift, code }`. */
export function parseShortcutCode(
  code: string | null,
): { mod: boolean; alt: boolean; shift: boolean; code: string } | null {
  if (!code) return null;
  let mod = false;
  let alt = false;
  let shift = false;
  let rest = code;
  while (true) {
    if (rest.startsWith("Mod+")) {
      mod = true;
      rest = rest.slice(4);
    } else if (rest.startsWith("Alt+")) {
      alt = true;
      rest = rest.slice(4);
    } else if (rest.startsWith("Shift+")) {
      shift = true;
      rest = rest.slice(6);
    } else {
      break;
    }
  }
  return { mod, alt, shift, code: rest };
}

/** The stored form of a pressed key, modifiers always in the same order. */
export function shortcutCodeOf(
  e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "code">,
): string {
  return (
    (e.metaKey || e.ctrlKey ? "Mod+" : "") +
    (e.altKey ? "Alt+" : "") +
    (e.shiftKey ? "Shift+" : "") +
    e.code
  );
}

/**
 * Match a `KeyboardEvent` against a stored shortcut code. Compares by
 * physical key position (`event.code`) so the binding works on any
 * keyboard layout. The `Mod+` prefix requires ⌘ (macOS) OR Ctrl
 * (Win/Linux). The `Alt+` prefix requires ⌥ Option (Alt); without it
 * Option must not be held, so ⌥⌘J and ⌘J are two keys. The match stays by
 * key position, also for keys that need Option to type their letter.
 * The `Shift+` prefix requires Shift. Bare bindings
 * (no prefix) tolerate Shift to keep behavior consistent with the
 * pre-Shift-prefix era — callers must order Shift+ checks before
 * bare checks to disambiguate (e.g. Shift+F vs F).
 */
export function matchShortcut(
  e: KeyboardEvent,
  code: string | null,
): boolean {
  const parsed = parseShortcutCode(code);
  if (!parsed) return false;
  if (e.code !== parsed.code) return false;
  if (parsed.mod) {
    if (!(e.metaKey || e.ctrlKey)) return false;
  } else {
    if (e.metaKey || e.ctrlKey) return false;
  }
  if (parsed.alt !== e.altKey) return false;
  if (parsed.shift && !e.shiftKey) return false;
  return true;
}

export function isFormatEnabled(settings: Settings, ext: string): boolean {
  const lower = ext.toLowerCase().replace(/^\./, "");
  if (lower === "markdown") return settings.formats.md;
  if ((ALL_FORMATS as readonly string[]).includes(lower)) {
    return settings.formats[lower as FormatId];
  }
  return false;
}

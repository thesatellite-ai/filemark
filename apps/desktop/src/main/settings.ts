import { DEFAULT_THEME, type ThemeSettings } from "../../../../packages/viewer-core/src/themeDefaults";
import {
  ALL_FORMATS,
  ALL_SHORTCUTS,
  AUTO_SAVE,
  DEFAULT_SETTINGS,
  EDITOR_RANGES,
  getShortcutCode,
  isShortcutEnabled,
  JSON_THEMES,
  mergeSettings,
  type Settings,
  type ShortcutId,
  WHITESPACE,
} from "../../../chrome-ext/src/app/settings";
import { FONTS, THEME_RANGES, THEMES } from "../../../chrome-ext/src/app/themeOptions";
import { fixedKeysOn, prettyKey, usLabel, type FixedKeyUse } from "../shared/features/keys";
import { menuItemOnKey } from "../shared/menuCommands";
import { DESKTOP_SHORTCUT_TEXT, rowOfKey } from "../shared/shortcutText";
import { UserError } from "./errors";
import { GITHUB, isAccount, isHost, isOwner, readNames, readPairs, writePairs } from "../shared/githubLink";

/**
 * Every value of the Settings page and the theme popover, by a dotted name.
 * This one list is what `filemark settings` shows and what it checks a new
 * value against. Site rules are left out, as on the desktop Settings page:
 * they are about web pages.
 */

/** The two values the window keeps in the shared storage. */
export interface Stored {
  theme: ThemeSettings;
  settings: Settings;
}

/** Storage keys of `Stored` in the shared shelf, as the window writes them. */
export const STORED_KEYS = { theme: "theme", settings: "settings" } as const;

export type SettingValue = string | number | boolean;

export type SettingKind =
  /** `about`: a line for a value, where its name alone does not say it. */
  | { type: "choice"; choices: readonly string[]; about?: Readonly<Record<string, string>> }
  | { type: "number"; min: number; max: number; step: number }
  | { type: "on-off" }
  /** A key such as "Mod+Shift+KeyF", or "off". */
  | { type: "key" }
  /** Owner to account, kept as one text ("acme=work, garden=home"); an object in the file. */
  | { type: "accounts" }
  /** Names of hosts, kept as one text ("a.example, b.example"); a list in the file. */
  | { type: "hosts" };

export interface SettingSpec {
  name: string;
  summary: string;
  kind: SettingKind;
  /** Which part of `Stored` it changes. */
  part: keyof Stored;
  /** The stored fields it reads and writes, as "fontSize" or "json.indent".
   *  The test that every stored field has a description uses these. */
  fields: string[];
  read(stored: Stored): SettingValue;
  /** `value` has passed `parseValue`. */
  write(stored: Stored, value: SettingValue): void;
}

/** One setting as `filemark settings` shows it. */
export interface SettingInfo {
  name: string;
  summary: string;
  type: SettingKind["type"];
  choices?: readonly string[];
  min?: number;
  max?: number;
  step?: number;
  default: SettingValue;
  value: SettingValue;
  /** A key's value as people read and type it ("⌥⌘R", "]", "off"); value keeps the stored form. For keys only. */
  valueText?: string;
  /** The same for the default. For keys only. */
  defaultText?: string;
  /** Other shortcuts on the same key; for keys only. */
  clashes?: string[];
  /** The Mac menu item on the same key; for keys only, when there is one. */
  menuClash?: string;
  /** Every key on the same key that Settings can't change: palette and menu
   *  keys, and keys of one place (place says where). For keys only. */
  sameKey?: FixedKeyUse[];
  /** Asked for a project: true when the value is the project's own. Only on
   *  the values a project can keep. */
  own?: boolean;
}

const ON_OFF: SettingKind = { type: "on-off" };

function themeValue<K extends "mode" | "fontFamily" | "fontSize" | "lineHeight" | "contentWidth" | "githubWidth">(
  name: string,
  key: K,
  summary: string,
  kind: SettingKind,
): SettingSpec {
  return {
    name,
    summary,
    kind,
    part: "theme",
    fields: [key],
    read: (s) => s.theme[key],
    write: (s, v) => void (s.theme = { ...s.theme, [key]: v }),
  };
}

type JsonKey = keyof Settings["json"];

function jsonValue(name: string, key: JsonKey, summary: string, kind: SettingKind): SettingSpec {
  return {
    name,
    summary,
    kind,
    part: "settings",
    fields: [`json.${key}`],
    read: (s) => s.settings.json[key] as SettingValue,
    write: (s, v) => void (s.settings = { ...s.settings, json: { ...s.settings.json, [key]: v } }),
  };
}

type EditorKey = keyof Settings["editor"];

function editorValue(name: string, key: EditorKey, summary: string, kind: SettingKind): SettingSpec {
  return {
    name,
    summary,
    kind,
    part: "settings",
    fields: [`editor.${key}`],
    read: (s) => s.settings.editor[key],
    write: (s, v) => void (s.settings = { ...s.settings, editor: { ...s.settings.editor, [key]: v } }),
  };
}

function githubValue(name: string, key: keyof Settings["github"], summary: string, kind: SettingKind): SettingSpec {
  return {
    name,
    summary,
    kind,
    part: "settings",
    fields: [`github.${key}`],
    read: (s) => s.settings.github[key],
    write: (s, v) => void (s.settings = { ...s.settings, github: { ...s.settings.github, [key]: v } }),
  };
}

/** "toggleReadingMode" -> "toggle-reading-mode". */
const kebab = (id: string): string => id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function shortcut(s: (typeof ALL_SHORTCUTS)[number]): SettingSpec {
  const id = s.id;
  const base = { name: `shortcuts.${kebab(id)}`, part: "settings" as const, fields: [`shortcuts.${id}`, `shortcutBindings.${id}`] };
  const enable = (stored: Stored, on: boolean): Settings["shortcuts"] => {
    const next = { ...stored.settings.shortcuts };
    if (on) delete next[id];
    else next[id] = false;
    return next;
  };
  // "1…9" is a row of keys and can only be turned on or off.
  if (s.defaultCode === null) {
    return {
      ...base,
      summary: `${s.label} (${s.chord}): ${(DESKTOP_SHORTCUT_TEXT[id] ?? s.description).replace(/\.$/, "")}.`,
      kind: ON_OFF,
      read: (stored) => stored.settings.shortcuts[id] !== false,
      write: (stored, v) => void (stored.settings = { ...stored.settings, shortcuts: enable(stored, v === true) }),
    };
  }
  return {
    ...base,
    summary: `${s.label}: ${(DESKTOP_SHORTCUT_TEXT[id] ?? s.description).replace(/\.$/, "")}.`,
    kind: { type: "key" },
    read: (stored) => (stored.settings.shortcuts[id] === false ? "off" : getShortcutCode(stored.settings, id)!),
    write(stored, v) {
      if (v === "off") {
        stored.settings = { ...stored.settings, shortcuts: enable(stored, false) };
        return;
      }
      const bindings = { ...stored.settings.shortcutBindings };
      if (v === s.defaultCode) delete bindings[id];
      else bindings[id] = String(v);
      stored.settings = { ...stored.settings, shortcuts: enable(stored, true), shortcutBindings: bindings };
    },
  };
}

const width = THEME_RANGES.width;

export const SETTINGS: SettingSpec[] = [
  themeValue("theme.mode", "mode", "Colours of the app and the documents.", { type: "choice", choices: THEMES.map((t) => t.id), about: Object.fromEntries(THEMES.map((t) => [t.id, `${t.label}: ${t.description}`])) }),
  themeValue("theme.font", "fontFamily", "Font of the documents.", { type: "choice", choices: FONTS }),
  themeValue("theme.text-size", "fontSize", "Text size of the documents, in px.", { type: "number", ...THEME_RANGES.fontSize }),
  themeValue("theme.line-height", "lineHeight", "Space between lines, times the text size.", { type: "number", ...THEME_RANGES.lineHeight }),
  themeValue("theme.width", "contentWidth", "Widest a document's text gets, in px.", { type: "number", ...width }),
  themeValue("theme.github-width", "githubWidth", "The same, in the GitHub view.", { type: "number", ...width }),
  {
    name: "sidebar.folders-first",
    summary: "Folders before files in the sidebar. Off: mixed, by name.",
    kind: ON_OFF,
    part: "settings",
    fields: ["sidebar.foldersFirst"],
    read: (s) => s.settings.sidebar.foldersFirst,
    write: (s, v) => void (s.settings = { ...s.settings, sidebar: { ...s.settings.sidebar, foldersFirst: v === true } }),
  },
  {
    name: "sidebar.preview-tabs",
    summary: "One click shows a file in a preview tab that the next click reuses. Off: every click opens a tab.",
    kind: ON_OFF,
    part: "settings",
    fields: ["sidebar.previewTabs"],
    read: (s) => s.settings.sidebar.previewTabs,
    write: (s, v) => void (s.settings = { ...s.settings, sidebar: { ...s.settings.sidebar, previewTabs: v === true } }),
  },
  {
    name: "sidebar.follow-file",
    summary: "The tree opens to the shown file and marks it.",
    kind: ON_OFF,
    part: "settings",
    fields: ["sidebar.followFile"],
    read: (s) => s.settings.sidebar.followFile,
    write: (s, v) => void (s.settings = { ...s.settings, sidebar: { ...s.settings.sidebar, followFile: v === true } }),
  },
  {
    name: "sidebar.ask-before-trash",
    summary: "Delete in the sidebar asks before files go to the Trash.",
    kind: ON_OFF,
    part: "settings",
    fields: ["sidebar.askBeforeTrash"],
    read: (s) => s.settings.sidebar.askBeforeTrash,
    write: (s, v) => void (s.settings = { ...s.settings, sidebar: { ...s.settings.sidebar, askBeforeTrash: v === true } }),
  },
  {
    name: "sidebar.close-deleted-tabs",
    summary: "A file deleted on disk, by Filemark or another app, closes its tabs in every group and on both sides. A tab with unsaved text stays, marked deleted, and saving writes the file again. A file back within a moment (a save, git checkout) keeps its tab. Off: the tab stays and says the file is gone.",
    kind: ON_OFF,
    part: "settings",
    fields: ["sidebar.closeDeletedTabs"],
    read: (s) => s.settings.sidebar.closeDeletedTabs,
    write: (s, v) => void (s.settings = { ...s.settings, sidebar: { ...s.settings.sidebar, closeDeletedTabs: v === true } }),
  },
  {
    name: "breadcrumbs",
    summary: "The line above the document: folder, directory, file and the heading being read.",
    kind: ON_OFF,
    part: "settings",
    fields: ["breadcrumbs"],
    read: (s) => s.settings.breadcrumbs,
    write: (s, v) => void (s.settings = { ...s.settings, breadcrumbs: v === true }),
  },
  ...ALL_FORMATS.map<SettingSpec>((format) => ({
    name: `formats.${format}`,
    summary: `Show .${format} files in projects.`,
    kind: ON_OFF,
    part: "settings",
    fields: [`formats.${format}`],
    read: (s) => s.settings.formats[format],
    write: (s, v) => void (s.settings = { ...s.settings, formats: { ...s.settings.formats, [format]: v === true } }),
  })),
  // jsonThemeMoved belongs to this setting: it keeps a "classic" picked after "auto" came.
  { ...jsonValue("json.theme", "theme", "Colours of the JSON view. auto: same as the app (light or dark).", { type: "choice", choices: JSON_THEMES }), fields: ["json.theme", "jsonThemeMoved"] },
  {
    ...jsonValue("json.collapse-depth", "collapsedDepth", "How deep JSON opens. none: all of it.", { type: "choice", choices: ["none", "1", "2", "3", "4", "5"], about: { none: "Open all of it.", "1": "Only the top level open." } }),
    read: (s) => (s.settings.json.collapsedDepth === false ? "none" : String(s.settings.json.collapsedDepth)),
    write: (s, v) => void (s.settings = { ...s.settings, json: { ...s.settings.json, collapsedDepth: v === "none" ? false : Number(v) } }),
  },
  jsonValue("json.shorten-after", "shortenTextAfterLength", "Shorten JSON strings longer than this. 0: never.", { type: "number", min: 0, max: 400, step: 10 }),
  jsonValue("json.indent", "indent", "Spaces per level when JSON is copied.", { type: "number", min: 0, max: 8, step: 1 }),
  jsonValue("json.data-types", "displayDataTypes", "Show the type next to each JSON value.", ON_OFF),
  jsonValue("json.object-size", "displayObjectSize", "Show how many items a JSON object or list has.", ON_OFF),
  jsonValue("json.clipboard", "enableClipboard", "Copy buttons on JSON values.", ON_OFF),
  jsonValue("json.hide-indices", "hideArrayIndices", "Hide the 0: 1: 2: labels in JSON lists.", ON_OFF),
  jsonValue("json.bare-view", "bareView", "JSON without its toolbar and frame.", ON_OFF),
  editorValue("editor.font-size", "fontSize", "Text size in the editor, in px.", { type: "number", ...EDITOR_RANGES.fontSize }),
  editorValue("editor.word-wrap", "wordWrap", "Long lines wrap in the editor. Off: they scroll sideways.", ON_OFF),
  editorValue("editor.minimap", "minimap", "A small map of the whole text at the editor's right edge.", ON_OFF),
  editorValue("editor.whitespace", "whitespace", "Show spaces and tabs as dots and arrows: none, in the selection, or all.", { type: "choice", choices: WHITESPACE, about: { none: "Draw no dots or arrows.", selection: "Only in the selected text.", all: "Everywhere." } }),
  editorValue("editor.tab-size", "tabSize", "Spaces a tab is wide, when the file does not show its own.", { type: "number", ...EDITOR_RANGES.tabSize }),
  editorValue("editor.auto-save", "autoSave", "Save by itself: off, after a pause in typing, or when you leave the file.", { type: "choice", choices: AUTO_SAVE, about: { off: "Save only with ⌘S.", pause: "Save after a pause in typing.", leave: "Save when you leave the file or the window." } }),
  editorValue("editor.auto-save-delay", "autoSaveMs", "The pause before auto save, in milliseconds.", { type: "number", ...EDITOR_RANGES.autoSaveMs }),
  githubValue("github.auto-update", "autoUpdate", "Bring folders from GitHub up to date when their project opens. A copy you changed is never touched.", ON_OFF),
  githubValue("github.accounts", "accounts", "Which gh account reads the repositories of an owner. An owner not named here: Filemark tries your accounts and remembers the one that works. Names only, never a token.", { type: "accounts" }),
  githubValue("github.hosts", "hosts", "GitHub Enterprise hosts whose links may be used, next to github.com.", { type: "hosts" }),
  {
    name: "shortcuts.all",
    summary: "All keyboard shortcuts below. Off turns every one off.",
    kind: ON_OFF,
    part: "settings",
    fields: ["allShortcutsDisabled"],
    read: (s) => !s.settings.allShortcutsDisabled,
    write: (s, v) => void (s.settings = { ...s.settings, allShortcutsDisabled: v !== true }),
  },
  ...ALL_SHORTCUTS.map(shortcut),
];

/** Stored fields that are about web pages, so not on the desktop app. */
export const BROWSER_ONLY_FIELDS = ["siteRules"];

export function defaults(): Stored {
  return { theme: { ...DEFAULT_THEME }, settings: mergeSettings(DEFAULT_SETTINGS) };
}

/** What the shelf holds, filled up with defaults as the window does it. */
export function readStored(shelf: Record<string, unknown>): Stored {
  const theme = shelf[STORED_KEYS.theme];
  return {
    theme: { ...DEFAULT_THEME, ...(typeof theme === "object" && theme !== null ? (theme as Partial<ThemeSettings>) : {}) },
    settings: mergeSettings(shelf[STORED_KEYS.settings] as Partial<Settings> | null),
  };
}

export function settingNamed(name: string): SettingSpec {
  const spec = SETTINGS.find((s) => s.name === name.toLowerCase());
  if (spec) return spec;
  const near = SETTINGS.filter((s) => s.name.startsWith(name.split(".")[0]!.toLowerCase())).map((s) => s.name);
  const hint = near.length ? ` Did you mean one of: ${near.slice(0, 12).join(", ")}?` : " See them all: filemark settings list";
  throw new UserError("not_found", `There is no setting "${name}".${hint}`);
}

/** The default is always allowed, even when it is off the step (the GitHub width). */
function onStep(value: number, kind: { min: number; step: number }): boolean {
  const steps = (value - kind.min) / kind.step;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

export const ACCOUNTS_SHAPE = "OWNER=ACCOUNT, more than one with commas between (acme=work, garden=home), or none";
export const HOSTS_SHAPE = "host names with commas between (git.example.com), or none";

export function parseValue(spec: SettingSpec, text: string): SettingValue {
  const word = text.trim();
  const fallback = spec.read(defaults());
  const { kind } = spec;
  const wrong = (allowed: string): never => {
    throw new UserError("invalid", `${spec.name} can't be "${text}". Allowed: ${allowed}.`);
  };
  switch (kind.type) {
    case "on-off": {
      const lower = word.toLowerCase();
      if (["on", "true", "yes"].includes(lower)) return true;
      if (["off", "false", "no"].includes(lower)) return false;
      return wrong("on or off");
    }
    case "choice":
      return kind.choices.find((c) => c.toLowerCase() === word.toLowerCase()) ?? wrong(kind.choices.join(", "));
    case "number": {
      const value = Number(word);
      const range = `${kind.min} to ${kind.max}, in steps of ${kind.step}`;
      if (!word || !Number.isFinite(value) || value < kind.min || value > kind.max) return wrong(range);
      if (value !== fallback && !onStep(value, kind)) return wrong(`${range} (or ${fallback})`);
      return value;
    }
    case "key":
      return word.toLowerCase() === "off" ? "off" : parseKey(spec, word);
    case "accounts": {
      if (word.toLowerCase() === "none") return "";
      const parts = readNames(word);
      const good = parts.every((part) => {
        const [owner, account, ...more] = part.split("=").map((s) => s.trim());
        return more.length === 0 && isOwner(owner ?? "") && isAccount(account ?? "");
      });
      return good ? writePairs(readPairs(word)) : wrong(ACCOUNTS_SHAPE);
    }
    case "hosts": {
      if (word.toLowerCase() === "none") return "";
      const hosts = [...new Set(readNames(word.toLowerCase()))].filter((h) => h !== GITHUB).sort();
      return hosts.every((h) => isHost(h) && h.includes(".")) ? hosts.join(", ") : wrong(HOSTS_SHAPE);
    }
  }
}

export const KEY_NAMES: Record<string, string> = {
  "]": "BracketRight",
  "[": "BracketLeft",
  "\\": "Backslash",
  "/": "Slash",
  ",": "Comma",
  ".": "Period",
  ";": "Semicolon",
  "'": "Quote",
  "`": "Backquote",
  "-": "Minus",
  "=": "Equal",
};

/** Named key codes, found by their lower-case name. */
const CODE_NAMES = new Map(
  [...Object.values(KEY_NAMES), "Space", "Enter", "Escape", "Tab", "Backspace", "Delete", "Home", "End", "PageUp", "PageDown", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].map(
    (name) => [name.toLowerCase(), name] as const,
  ),
);

/**
 * "cmd+k", "shift+f", "alt+cmd+j", "]" or the stored form "Mod+KeyK". Stored as
 * the Settings page stores a pressed key: "Mod+", "Alt+", "Shift+", then the
 * physical key code.
 */
export function parseKey(spec: SettingSpec, text: string): string {
  // "⌥⌘R" as the app shows it: the signs before the key, without "+".
  const signs = /^([⌘⌥⇧]+)([^⌘⌥⇧+].*)$/.exec(text);
  const parts = signs ? [...signs[1]!, signs[2]!] : text.split(/\+(?=.)/);
  const key = parts.pop()!;
  let mod = false;
  let alt = false;
  let shift = false;
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (["mod", "cmd", "command", "⌘"].includes(lower)) mod = true;
    else if (["alt", "option", "opt", "⌥"].includes(lower)) alt = true;
    else if (["shift", "⇧"].includes(lower)) shift = true;
    else throw new UserError("invalid", `${spec.name}: only cmd, option and shift can go with a key, not "${part}".`);
  }
  let code: string | undefined;
  if (/^[a-z]$/i.test(key)) code = `Key${key.toUpperCase()}`;
  else if (/^[0-9]$/.test(key)) code = `Digit${key}`;
  else if (KEY_NAMES[key]) code = KEY_NAMES[key];
  // Key codes in any case: "keyb" is KeyB, "bracketright" is BracketRight.
  else if (/^key[a-z]$/i.test(key)) code = `Key${key.slice(3).toUpperCase()}`;
  else if (/^digit[0-9]$/i.test(key)) code = `Digit${key.slice(5)}`;
  else if (/^f[0-9]{1,2}$/i.test(key)) code = key.toUpperCase();
  else if (CODE_NAMES.has(key.toLowerCase())) code = CODE_NAMES.get(key.toLowerCase());
  else if (/^[A-Z][a-zA-Z]+$/.test(key)) code = key;
  if (!code) throw new UserError("invalid", `${spec.name}: "${key}" is not a key. Examples: k, shift+f, cmd+k, option+cmd+j, ], /, KeyK, BracketRight.`);
  return `${mod ? "Mod+" : ""}${alt ? "Alt+" : ""}${shift ? "Shift+" : ""}${code}`;
}

/** "Mod+Alt+KeyR" as "⌥⌘R", "BracketRight" as "]": as on the keys of a US keyboard. */
const readableKey = (value: SettingValue): string => (value === "off" ? "off" : prettyKey(String(value), usLabel));

/** Shortcuts that share a key, like the Settings page warns about. */
function clashesOf(stored: Stored, spec: SettingSpec): string[] {
  const own = ALL_SHORTCUTS.find((s) => `shortcuts.${kebab(s.id)}` === spec.name);
  const code = own && getShortcutCode(stored.settings, own.id as ShortcutId);
  if (!own || !code) return [];
  const same = ALL_SHORTCUTS.filter((s) => s.id !== own.id && getShortcutCode(stored.settings, s.id) === code).map((s) => `shortcuts.${kebab(s.id)}`);
  // A key of a row, such as 1…9 or ⌥⌘1…⌥⌘9, while that row is on.
  const row = rowOfKey(code);
  return row && row !== own.id && isShortcutEnabled(stored.settings, row) ? [...same, `shortcuts.${kebab(row)}`] : same;
}

/** Keys Settings can't change on the same key, from the shortcut list Help shows. */
function sameKeyOf(stored: Stored, spec: SettingSpec): FixedKeyUse[] {
  const own = ALL_SHORTCUTS.find((s) => `shortcuts.${kebab(s.id)}` === spec.name);
  if (!own || !isShortcutEnabled(stored.settings, own.id)) return [];
  const code = getShortcutCode(stored.settings, own.id as ShortcutId);
  return code ? fixedKeysOn(code) : [];
}

/** The menu item a shortcut's key also belongs to. */
function menuClashOf(stored: Stored, spec: SettingSpec): { menuClash?: string } {
  const own = ALL_SHORTCUTS.find((s) => `shortcuts.${kebab(s.id)}` === spec.name);
  const code = own && getShortcutCode(stored.settings, own.id as ShortcutId);
  const item = code ? menuItemOnKey(code) : undefined;
  return item ? { menuClash: item.title.replace("…", "") } : {};
}

export function describe(stored: Stored, spec: SettingSpec): SettingInfo {
  const { kind } = spec;
  return {
    name: spec.name,
    summary: spec.summary,
    type: kind.type,
    ...(kind.type === "choice" && { choices: kind.choices }),
    ...(kind.type === "number" && { min: kind.min, max: kind.max, step: kind.step }),
    default: spec.read(defaults()),
    value: spec.read(stored),
    ...(kind.type === "key" && { valueText: readableKey(spec.read(stored)), defaultText: readableKey(spec.read(defaults())) }),
    ...(kind.type === "key" && { clashes: clashesOf(stored, spec) }),
    ...(kind.type === "key" && menuClashOf(stored, spec)),
    ...(kind.type === "key" && { sameKey: sameKeyOf(stored, spec) }),
  };
}

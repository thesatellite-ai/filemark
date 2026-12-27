import { ALL_SHORTCUTS, getShortcutCode, isShortcutEnabled, type Settings, type ShortcutId } from "../../../../chrome-ext/src/app/settings";
import { menuClashText, menuItemOnKey } from "../menuCommands";
import table from "./commandTable.json";
import { FEATURES } from "./index";
import type { FeatureArea } from "./types";

/**
 * Commands and keys without a running window. `commandTable.json` is the
 * window's own list of palette commands with their keys under the default
 * settings; the help test writes it from `renderer/src/commands.ts` and fails
 * when it is out of date.
 * The user's own keys are put in from the saved settings.
 */

export interface CommandRow {
  /** Palette command id. */
  id: string;
  title: string;
  /** Its group in the palette. */
  group: string;
  /** As the window shows them with the default settings: "⌘K". Often none. */
  keys: string[];
  /** Set when Settings, Shortcuts can change or turn off its key. */
  shortcut?: ShortcutId;
  /** Other words people use for it ("quick open"), as in the palette. */
  words?: string[];
}

export const COMMAND_TABLE = table as CommandRow[];

/** Writes "Mod+Shift+KeyP" as "⇧⌘P". `label` gives the letter on the key. */
export function prettyKey(code: string, label: (code: string) => string): string {
  const parts = code.split("+");
  const has = (name: string, sign: string): string => (parts.includes(name) ? sign : "");
  return has("Ctrl", "⌃") + has("Alt", "⌥") + has("Shift", "⇧") + has("Mod", "⌘") + label(parts.at(-1)!);
}

/** The labels of a US keyboard, for the command line and for keys of one place. */
const NAMED: Record<string, string> = {
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Space: "Space",
  Enter: "↵",
  Escape: "Esc",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Backspace: "⌫",
};

export function usLabel(code: string): string {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return NAMED[code] ?? code;
}

/** The keys of a row after the user's changes: the Settings key is the first
 *  one the window shows, so it is swapped, or taken out when turned off. */
export function userKeys(row: CommandRow, settings: Settings): { keys: string[]; changed: boolean; off: boolean } {
  if (!row.shortcut) return { keys: row.keys, changed: false, off: false };
  const spec = ALL_SHORTCUTS.find((s) => s.id === row.shortcut)!;
  const shown = spec.defaultCode === null ? spec.chord : prettyKey(spec.defaultCode, usLabel);
  const rest = row.keys[0] === shown ? row.keys.slice(1) : row.keys;
  if (!isShortcutEnabled(settings, row.shortcut)) return { keys: rest, changed: false, off: true };
  const code = getShortcutCode(settings, row.shortcut);
  const own = code === null ? spec.chord : prettyKey(code, usLabel);
  return { keys: [own, ...rest], changed: own !== shown, off: false };
}

/** The area of the first feature that lists a command. */
export function areaOfCommand(id: string): FeatureArea | undefined {
  return FEATURES.find((f) => f.commands?.includes(id))?.area;
}

/** "toggleRaw" -> "shortcuts.toggle-raw": the setting that changes a shortcut's key. */
export const shortcutSetting = (id: ShortcutId): string => `shortcuts.${id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;

/** "Mod+KeyG or F4" as "⌘G or F4". */
export const placeKeys = (keys: string): string =>
  keys
    .split(" ")
    .map((part) => (part === "or" || part === "then" ? part : prettyKey(part, usLabel)))
    .join(" ");

/** One row of the shortcut list, as Help and `filemark shortcuts` show it. */
export interface ShortcutListRow {
  area: string;
  /** The palette command, or null for a key that works in one place. */
  command: string | null;
  title: string;
  feature: string | null;
  keys: string[];
  /** Other words people use for it, as in the palette. */
  words: string[];
  /** The key is not the default one: it was changed in Settings. */
  changed: boolean;
  /** Turned off in Settings. */
  off: boolean;
  /** The setting that changes this key, or null when the key is fixed. */
  setting: string | null;
  /** The key can be changed in Settings (or with filemark settings set). */
  changeable: boolean;
  /** Where the key works, for a key of one place ("Find in page"); null: in the whole window. */
  place: string | null;
}

/** Every key of the app: the palette's (which has the menu's too), then the
 *  ones that work in one place. The list of the Help page. */
export function shortcutList(settings: Settings): ShortcutListRow[] {
  const rows: ShortcutListRow[] = COMMAND_TABLE.flatMap((row) => {
    const keys = userKeys(row, settings);
    if (keys.keys.length === 0 && !keys.off) return [];
    const feature = FEATURES.find((f) => f.commands?.includes(row.id));
    const setting = row.shortcut ? shortcutSetting(row.shortcut) : null;
    return [{ area: areaOfCommand(row.id) ?? row.group, command: row.id, title: row.title, feature: feature?.id ?? null, ...keys, words: row.words ?? [], setting, changeable: setting !== null, place: null }];
  });
  for (const f of FEATURES) {
    for (const k of f.keys ?? []) {
      rows.push({ area: f.area, command: null, title: `${f.title}: ${k.does}`, feature: f.id, keys: [placeKeys(k.keys)], words: [], changed: false, off: false, setting: null, changeable: false, place: k.menu ? null : f.title });
    }
  }
  return rows;
}

/** "⌘G or F4" -> ["⌘G", "F4"]; "1…9" -> ["1", …, "9"]. A key pressed after another ("then") is not one key. */
function singleKeys(keys: string): string[] {
  return keys.split(" or ").flatMap((key) => {
    if (key.includes(" then ")) return [];
    const range = /^(\D*)1…\1?9$/.exec(key);
    return range ? Array.from({ length: 9 }, (_, i) => `${range[1]}${i + 1}`) : [key];
  });
}

/** A key that Settings can't change, on the same key as a picked one. */
export interface FixedKeyUse {
  title: string;
  /** The palette command, or null for a key of one place. */
  command: string | null;
  /** Where it works, for a key of one place; null: in the whole window. */
  place: string | null;
  /** The Mac menu has an item on this key. */
  menu: boolean;
}

/**
 * The fixed keys of the shortcut list on this key: palette and menu keys that
 * Settings can't change, and keys of one place. Shortcuts that Settings can
 * change are left out; their clashes are told on their own.
 */
export function fixedKeysOn(code: string): FixedKeyUse[] {
  const key = prettyKey(code, usLabel);
  const fixedKeys = (row: CommandRow): string[] => {
    if (!row.shortcut) return row.keys;
    // The first key is the setting's; the others are fixed.
    const spec = ALL_SHORTCUTS.find((s) => s.id === row.shortcut)!;
    const shown = spec.defaultCode === null ? spec.chord : prettyKey(spec.defaultCode, usLabel);
    return row.keys[0] === shown ? row.keys.slice(1) : row.keys;
  };
  const menu = menuItemOnKey(code);
  const uses: FixedKeyUse[] = COMMAND_TABLE.filter((row) => fixedKeys(row).flatMap(singleKeys).includes(key)).map((row) => {
    const inMenu = row.id === menu?.id;
    // A menu item is named as the menu names it.
    return { title: (inMenu ? menu.title : row.title).replace(/…$/, ""), command: row.id, place: null, menu: inMenu };
  });
  // A menu item's second key ("Zoom in" on ⇧⌘=) is not in the palette's list.
  if (menu && !uses.some((u) => u.menu)) uses.unshift({ title: menu.title.replace(/…$/, ""), command: menu.id, place: null, menu: true });
  for (const f of FEATURES) {
    // Mac menu keys are told as the menu item above.
    for (const k of f.keys ?? []) if (!k.menu && singleKeys(placeKeys(k.keys)).includes(key)) uses.push({ title: `${f.title}: ${k.does}`, command: null, place: f.title, menu: false });
  }
  return uses;
}

/** One line about a fixed key on the same key, for Settings and the command line. */
export const fixedKeyText = (use: FixedKeyUse): string =>
  use.menu
    ? menuClashText(use.title)
    : use.place
    ? `Same key as "${use.title}", which works only in ${use.place}.`
    : `Same key as "${use.title}", which can't be changed. This shortcut runs instead.`;

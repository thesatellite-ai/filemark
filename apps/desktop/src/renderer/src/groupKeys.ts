import { ALL_SHORTCUTS, isShortcutEnabled, useSettings, type ShortcutId } from "@/app/settings";
import type { SystemKey } from "../../shared/contract";
import { prettyKey, shortcutSetting, usLabel } from "../../shared/features/keys";

/**
 * The two rows of keys for tab groups 1 to 9: ⌃1…⌃9 and ⌥⌘1…⌥⌘9. The Mac may
 * keep ⌃1 for "Switch to Desktop 1"; then that key never reaches the window,
 * and the other row is the one that works.
 */

interface GroupRow {
  shortcut: ShortcutId;
  /** The key of group `n`, written as the settings write keys. */
  code(n: number): string;
  /** The modifiers of a key press, digit aside. */
  held(e: KeyboardEvent): boolean;
}

export const GROUP_ROWS: readonly GroupRow[] = [
  { shortcut: "groupKeysCtrl", code: (n) => `Ctrl+Digit${n}`, held: (e) => e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey },
  { shortcut: "groupKeysAltCmd", code: (n) => `Mod+Alt+Digit${n}`, held: (e) => e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey },
];

const DIGIT = /^Digit([1-9])$/;
/** How many groups have a key. */
export const KEYED_GROUPS = 9;

let systemKeys: SystemKey[] = [];

/** The keys the Mac keeps, as the main process read them at start. */
export function setSystemKeys(keys: SystemKey[]): void {
  systemKeys = keys;
}

/** What the Mac does with this key instead, if it keeps it. */
export const systemKeyOn = (code: string): SystemKey | undefined => systemKeys.find((k) => k.code === code);

const isOn = (row: GroupRow): boolean => isShortcutEnabled(useSettings.getState().settings, row.shortcut);

/** The row and group number of a key press: ⌃3 or ⌥⌘3 is group 3. */
export function groupKeyOf(e: KeyboardEvent): { row: GroupRow; number: number } | null {
  const digit = DIGIT.exec(e.code);
  const row = digit ? GROUP_ROWS.find((r) => r.held(e)) : undefined;
  return row && digit && isOn(row) ? { row, number: Number(digit[1]) } : null;
}

const pretty = (code: string): string => prettyKey(code, usLabel);

/** The key that shows group `n` here: the first row that is on and whose key
 *  the Mac does not keep. Null when none does. */
export function groupKey(n: number): string | null {
  if (n < 1 || n > KEYED_GROUPS) return null;
  const row = GROUP_ROWS.find((r) => isOn(r) && !systemKeyOn(r.code(n)));
  return row ? pretty(row.code(n)) : null;
}

/** "⌥⌘1…⌥⌘9": the row that works, for a tooltip. */
export function groupKeysText(): string | null {
  const row = GROUP_ROWS.find((r) => isOn(r) && !systemKeyOn(r.code(1)));
  return row ? ALL_SHORTCUTS.find((s) => s.id === row.shortcut)!.chord : null;
}

/** Says why a row of group keys does nothing here, when the Mac keeps its keys. */
export function groupRowNote(shortcut: ShortcutId): string | null {
  const row = GROUP_ROWS.find((r) => r.shortcut === shortcut);
  const taken = row ? Array.from({ length: KEYED_GROUPS }, (_, i) => systemKeyOn(row.code(i + 1))).filter((k) => k !== undefined) : [];
  if (!row || taken.length === 0) return null;
  const first = taken[0]!;
  const keys = taken.map((k) => pretty(k.code)).join(", ");
  const other = GROUP_ROWS.find((r) => r !== row)!;
  return `Your Mac keeps ${keys} for itself (${first.name}${taken.length > 1 ? " and more" : ""}), so ${taken.length > 1 ? "they never reach" : "it never reaches"} Filemark. Use ${ALL_SHORTCUTS.find((s) => s.id === other.shortcut)!.chord} instead, or turn the Mac's shortcut off in System Settings › Keyboard › Keyboard Shortcuts › Mission Control.`;
}

/** What the Mac keeps of the keys these settings set, for the Help page. */
export const systemNotes = (settings: readonly string[] = []): string[] =>
  GROUP_ROWS.filter((r) => settings.includes(shortcutSetting(r.shortcut))).flatMap((r) => groupRowNote(r.shortcut) ?? []);

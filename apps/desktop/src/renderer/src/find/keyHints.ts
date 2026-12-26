// Keys shown in the find bar and the search panel, read when shown, so keys
// changed in Settings and other keyboard layouts show right.
import type { MatchOptions } from "../../../shared/textMatch";
import { commandById } from "../commands";
import { keyLabel, keysOf } from "../keys";

/** The match options' fixed keys: ⌥⌘ and a letter, in the bar and the panel. */
export const OPTION_KEYS: Record<string, keyof MatchOptions> = { KeyC: "matchCase", KeyW: "wholeWord", KeyR: "regex" };

const OPTION_CODE: Record<keyof MatchOptions, string> = { matchCase: "KeyC", wholeWord: "KeyW", regex: "KeyR" };

/** The option a ⌥⌘ key press turns on or off, if any. */
export function optionOf(e: { metaKey: boolean; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; code: string }): keyof MatchOptions | undefined {
  return e.metaKey && e.altKey && !e.shiftKey && !e.ctrlKey ? OPTION_KEYS[e.code] : undefined;
}

export const optionKey = (option: keyof MatchOptions): string => `⌥⌘${keyLabel(OPTION_CODE[option])}`;

/** The key that runs a palette command now, or "" when it has none. */
export function commandKey(id: string): string {
  const command = commandById(id);
  return command ? (keysOf(command)[0] ?? "") : "";
}

/** "Next match (⌘G, Enter)": a title with the keys that have one. */
export const withKeys = (title: string, ...keys: string[]): string => {
  const shown = keys.filter(Boolean);
  return shown.length ? `${title} (${shown.join(", ")})` : title;
};

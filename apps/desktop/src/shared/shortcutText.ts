import type { ShortcutId } from "../../../chrome-ext/src/app/settings";

/**
 * What a shortcut does, where the extension's text is only true in Chrome
 * ("Chrome reserves every ⌘ tab shortcut"). The Settings page and
 * `filemark settings` both use these.
 */
export const DESKTOP_SHORTCUT_TEXT: Partial<Record<ShortcutId, string>> = {
  nextTab: "Activate the next tab.",
  closeTab: "Close the active tab. ⌘W does the same.",
  jumpToTab: "Activate the tab at that position.",
  toggleSidebar: "Show / hide the sidebar",
  groupKeysCtrl: "Show the tab group at that number. The Mac may keep ⌃1 and ⌃2 for \"Switch to Desktop\"; then they never reach Filemark.",
  groupKeysAltCmd: "Show the tab group at that number. Works where the Mac keeps ⌃1.",
};

/** Shortcuts that are a row of keys, and the keys in each row. */
const KEY_ROWS: Partial<Record<ShortcutId, RegExp>> = {
  jumpToTab: /^Digit[1-9]$/,
  groupKeysCtrl: /^Ctrl\+Digit[1-9]$/,
  groupKeysAltCmd: /^Mod\+Alt\+Digit[1-9]$/,
};

/** The row of keys a key belongs to, such as ⌥⌘3 to the tab group keys. */
export const rowOfKey = (code: string): ShortcutId | undefined =>
  (Object.keys(KEY_ROWS) as ShortcutId[]).find((id) => KEY_ROWS[id]!.test(code));

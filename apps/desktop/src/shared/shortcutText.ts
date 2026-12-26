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
};

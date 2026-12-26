import { allCommands, commandById, titleOf, type Command } from "./commands";
import { keysOf } from "./keys";

/**
 * Every button of the window shows its name and its key on hover. The shell's
 * buttons come from the extension, whose titles name the extension's keys, so
 * the key here is always read from the window's own commands: a key changed
 * in Settings shows changed.
 */

/** Buttons whose name is not their command's title, by aria-label or title. */
const BUTTON_COMMANDS: Record<string, string> = {
  "Toggle sidebar": "sidebar",
  "Close sidebar": "sidebar",
  Star: "star",
  Unstar: "star",
  "Revision mode": "revision-mode",
  "Notes panel": "notes",
  TOC: "contents",
  "Reveal in sidebar": "show-in-sidebar",
  "GitHub preview": "github",
  "Reading mode": "reading-mode",
  "Add folder": "add-folder",
  "Open folder": "open-folder",
  Search: "search",
  "Tasks panel": "tasks",
  "Close tasks panel": "tasks",
  Help: "help",
  Appearance: "theme",
  Options: "settings",
  "Clear recent list": "clear-recent",
  "Expand all": "expand-all",
  "Collapse all": "collapse-all",
  // The corner button over the document; viewers have other "Fullscreen" buttons.
  "Fullscreen (F)": "fullscreen",
};

/** "Search (⌘K)" -> "search", "Go to file…" -> "go to file". */
const plain = (text: string): string =>
  text
    .replace(/\s*\([^)]*\)\s*$/, "")
    .replace(/…$/, "")
    .trim()
    .toLowerCase();

function commandFor(name: string, title: string): Command | undefined {
  const id = BUTTON_COMMANDS[title] ?? BUTTON_COMMANDS[name] ?? (/^Close .+/.test(name) && /⌘W|\(X\)/.test(title) ? "close-tab" : undefined);
  if (id) return commandById(id);
  const wanted = plain(name);
  return allCommands().find((c) => plain(titleOf(c)) === wanted);
}

/** The name and key of a button as the window runs it, or null when it has no name. */
export function buttonTitle(name: string, title = name): string | null {
  const shown = (title || name).trim();
  if (!shown) return null;
  const command = commandFor(name.trim(), title.trim());
  const key = command ? keysOf(command)[0] : undefined;
  // The extension's own key in brackets is dropped; it may not be the key here.
  const base = command && /\([^)]*\)\s*$/.test(shown) ? shown.replace(/\s*\([^)]*\)\s*$/, "") : shown;
  return key ? `${base} (${key})` : base;
}

/** "New project (⌘N)" for a button with a key, else nothing: its text already names it. */
function keyedTitle(text: string): string {
  const title = text ? buttonTitle(text) : null;
  return title && title !== text ? title : "";
}

const BUTTONS = 'button, [role="button"], [role="tab"], [role="menuitem"]';
/** The shown document, where the viewers draw. */
const DOCUMENT = "[data-fv-file]";
/** The title as the page wrote it, and the one put there on the last hover:
 *  when the page changed it since ("Star" became "Unstar"), the page's wins. */
const OWN_TITLE = "data-own-title";
const SHOWN_TITLE = "data-shown-title";

/** Sets the title of a button when the pointer comes onto it. */
export function keepButtonTitles(): void {
  document.addEventListener(
    "pointerover",
    (e) => {
      const el = (e.target as Element | null)?.closest?.(BUTTONS);
      if (!(el instanceof HTMLElement) || el.querySelector(BUTTONS)) return;
      // A viewer's own buttons ("Zoom in" on a diagram) are not the window's commands.
      if (el.closest(DOCUMENT)) return;
      if (el.getAttribute(SHOWN_TITLE) !== el.title) el.setAttribute(OWN_TITLE, el.title);
      const own = el.getAttribute(OWN_TITLE) ?? "";
      const name = el.getAttribute("aria-label") ?? "";
      const text = (el.textContent ?? "").trim();
      // A button named only by its visible text gets a title just for its key.
      const title = name || own ? (buttonTitle(name || own, own || name) ?? "") : keyedTitle(text);
      el.title = title;
      el.setAttribute(SHOWN_TITLE, title);
    },
    true,
  );
}

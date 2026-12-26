import { getKeyboardLabels } from "@/app/keyboardLabels";
import { ALL_SHORTCUTS, isShortcutEnabled, useSettings } from "@/app/settings";
import { codesOf, isTabDigit, isTyping, type KeyBinding } from "@/app/shellCommands";
import { useShellUi } from "@/app/shellUi";
import { allCommands, runCommand, type Command } from "./commands";
import { useWindow } from "./windowState";

/** "Mod+Shift+KeyP" in one fixed order, so that equal keys are equal texts. */
function chord(mod: boolean, alt: boolean, shift: boolean, code: string): string {
  return `${mod ? "Mod+" : ""}${alt ? "Alt+" : ""}${shift ? "Shift+" : ""}${code}`;
}

function normalize(code: string): string {
  const parts = code.split("+");
  return chord(parts.includes("Mod"), parts.includes("Alt"), parts.includes("Shift"), parts.at(-1)!);
}

const isFree = ({ shortcut }: KeyBinding): boolean => shortcut === undefined;

/** Which command each key runs. A key the user chose in the settings wins over
 *  a fixed one. */
function keyMap(): Map<string, Command> {
  const { settings } = useSettings.getState();
  const map = new Map<string, Command>();
  const chosenFirst = [...allCommands()].sort((a, b) => Number(isFree(a)) - Number(isFree(b)));
  for (const command of chosenFirst) {
    for (const code of codesOf(command, settings)) {
      const key = normalize(code);
      if (!map.has(key)) map.set(key, command);
    }
  }
  return map;
}

/** The letter on the user's own keyboard. */
let labelOf = (code: string): string => code;

export async function loadKeyLabels(): Promise<void> {
  const { codeToChar } = await getKeyboardLabels();
  labelOf = (code) => {
    const char = codeToChar(code);
    return char.length === 1 ? char.toUpperCase() : char;
  };
}

function pretty(code: string): string {
  const parts = code.split("+");
  const has = (name: string, sign: string): string => (parts.includes(name) ? sign : "");
  return has("Ctrl", "⌃") + has("Alt", "⌥") + has("Shift", "⇧") + has("Mod", "⌘") + labelOf(parts.at(-1)!);
}

/** The keys that really run this command now, ready to show. */
export function keysOf(command: Command): string[] {
  const { settings } = useSettings.getState();
  if (command.shortcut === "jumpToTab") {
    const { chord: range } = ALL_SHORTCUTS.find((s) => s.id === "jumpToTab")!;
    return isShortcutEnabled(settings, "jumpToTab") ? [range] : [];
  }
  const map = keyMap();
  const own = codesOf(command, settings).filter((code) => map.get(normalize(code))?.id === command.id);
  return [...own.slice(0, 1), ...(command.alsoKeys ?? [])].map(pretty);
}

function commandFor(e: KeyboardEvent): Command | undefined {
  if (e.ctrlKey) return undefined; // text editing and the system use these
  const map = keyMap();
  const exact = map.get(chord(e.metaKey, e.altKey, e.shiftKey, e.code));
  if (exact) return exact;
  if (isTabDigit(e) && isShortcutEnabled(useSettings.getState().settings, "jumpToTab")) {
    return allCommands().find((c) => c.shortcut === "jumpToTab");
  }
  // On some keyboards a plain key such as "/" needs Shift.
  return e.metaKey || e.altKey ? undefined : map.get(e.code);
}

/** Every key press in the window ends up here, unless a control used it. */
export function listenForKeys(): void {
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    const command = commandFor(e);
    if (!command) return;
    const { overlay } = useWindow.getState();
    if (!e.metaKey && (isTyping(e) || overlay || useShellUi.getState().searchOpen)) return;
    if (overlay?.kind === "new-project" && !command.inDialogs) {
      e.preventDefault(); // the menu would run it otherwise
      return;
    }
    if (e.repeat && !command.repeats) {
      e.preventDefault();
      return;
    }
    if (runCommand(command, e)) e.preventDefault();
  });
}

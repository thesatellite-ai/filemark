import { getKeyboardLabels } from "@/app/keyboardLabels";
import { ALL_SHORTCUTS, isShortcutEnabled, useSettings } from "@/app/settings";
import { codesOf, isTabDigit, isTyping, type KeyBinding } from "@/app/shellCommands";
import { useShellUi } from "@/app/shellUi";
import { prettyKey } from "../../shared/features/keys";
import { allCommands, runCommand, type Command } from "./commands";
import { groupKeyOf } from "./groupKeys";
import { useWindow } from "./windowState";

/** "Ctrl+Mod+Shift+KeyP" in one fixed order, so that equal keys are equal texts. */
function chord(ctrl: boolean, mod: boolean, alt: boolean, shift: boolean, code: string): string {
  return `${ctrl ? "Ctrl+" : ""}${mod ? "Mod+" : ""}${alt ? "Alt+" : ""}${shift ? "Shift+" : ""}${code}`;
}

function normalize(code: string): string {
  const parts = code.split("+");
  return chord(parts.includes("Ctrl"), parts.includes("Mod"), parts.includes("Alt"), parts.includes("Shift"), parts.at(-1)!);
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

/** The letter on the user's keyboard for a key code, such as "KeyK". */
export const keyLabel = (code: string): string => labelOf(code);

const pretty = (code: string): string => prettyKey(code, labelOf);

/** The keys that really run this command now, ready to show. */
export function keysOf(command: Command): string[] {
  const { settings } = useSettings.getState();
  // A row of keys, such as 1…9, has no single key.
  const row = command.shortcut && ALL_SHORTCUTS.find((s) => s.id === command.shortcut && s.defaultCode === null);
  if (row) return isShortcutEnabled(settings, row.id) ? [row.chord] : [];
  const map = keyMap();
  const own = codesOf(command, settings).filter((code) => map.get(normalize(code))?.id === command.id);
  return [...own.slice(0, 1), ...(command.alsoKeys ?? [])].map(pretty);
}

function commandFor(e: KeyboardEvent): Command | undefined {
  const map = keyMap();
  const exact = map.get(chord(e.ctrlKey, e.metaKey, e.altKey, e.shiftKey, e.code));
  // A key the user chose wins over a row of keys.
  if (exact) return exact;
  const group = groupKeyOf(e);
  if (group) return allCommands().find((c) => c.shortcut === group.row.shortcut);
  // Other ⌃ keys belong to text editing and the system.
  if (e.ctrlKey) return undefined;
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
    if ((overlay?.kind === "new-project" || overlay?.kind === "github") && !command.inDialogs) {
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

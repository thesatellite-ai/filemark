import { UserError } from "../errors";
import { MENU_COMMANDS, ROLE_MENU_ITEMS, type MenuCommand } from "../../shared/menuCommands";

/** A key as the page and the Mac's text editing take it. */
export interface Key {
  /** As people write it: "Cmd+Shift+P". */
  name: string;
  /** As the settings write it: "Mod+Shift+KeyP". */
  chord: string;
  key: string;
  code: string;
  /** Windows key number, which web pages still read as keyCode. */
  number: number;
  /** What it types; left out for a key that types nothing. */
  text?: string;
  modifiers: number;
  /** What the Mac's text editing does with it. */
  commands: string[];
}

const MODIFIERS: Record<string, { bit: number; chord: string; name: string }> = {
  alt: { bit: 1, chord: "Alt", name: "Option" },
  option: { bit: 1, chord: "Alt", name: "Option" },
  opt: { bit: 1, chord: "Alt", name: "Option" },
  ctrl: { bit: 2, chord: "Ctrl", name: "Ctrl" },
  control: { bit: 2, chord: "Ctrl", name: "Ctrl" },
  cmd: { bit: 4, chord: "Mod", name: "Cmd" },
  command: { bit: 4, chord: "Mod", name: "Cmd" },
  mod: { bit: 4, chord: "Mod", name: "Cmd" },
  meta: { bit: 4, chord: "Mod", name: "Cmd" },
  shift: { bit: 8, chord: "Shift", name: "Shift" },
};
const SHIFT = 8;
const CMD = 4;
const CTRL = 2;
const ALT = 1;

/** name: [key, code, number, text] */
const NAMED: Record<string, [string, string, number, string?]> = {
  enter: ["Enter", "Enter", 13, "\r"],
  return: ["Enter", "Enter", 13, "\r"],
  escape: ["Escape", "Escape", 27],
  esc: ["Escape", "Escape", 27],
  tab: ["Tab", "Tab", 9],
  space: [" ", "Space", 32, " "],
  backspace: ["Backspace", "Backspace", 8],
  delete: ["Delete", "Delete", 46],
  up: ["ArrowUp", "ArrowUp", 38],
  down: ["ArrowDown", "ArrowDown", 40],
  left: ["ArrowLeft", "ArrowLeft", 37],
  right: ["ArrowRight", "ArrowRight", 39],
  home: ["Home", "Home", 36],
  end: ["End", "End", 35],
  pageup: ["PageUp", "PageUp", 33],
  pagedown: ["PageDown", "PageDown", 34],
  ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i + 1}`, [`F${i + 1}`, `F${i + 1}`, 112 + i]])),
};
for (const way of ["up", "down", "left", "right"]) NAMED[`arrow${way}`] = NAMED[way]!;

/** The US keyboard's other keys: plain, with Shift, code, number. */
const SIGNS: [string, string, string, number][] = [
  ["`", "~", "Backquote", 192],
  ["-", "_", "Minus", 189],
  ["=", "+", "Equal", 187],
  ["[", "{", "BracketLeft", 219],
  ["]", "}", "BracketRight", 221],
  ["\\", "|", "Backslash", 220],
  [";", ":", "Semicolon", 186],
  ["'", '"', "Quote", 222],
  [",", "<", "Comma", 188],
  [".", ">", "Period", 190],
  ["/", "?", "Slash", 191],
  ...[..."0123456789"].map((d, i): [string, string, string, number] => [d, ")!@#$%^&*("[i]!, `Digit${d}`, 48 + i]),
];

/** "cmd+shift+p", "Escape", "a", "?". */
export function parseKey(written: string): Key {
  // "cmd++" is ⌘ and the plus key.
  const parts = written.length > 1 ? written.replace(/\+\+$/, "+Plus").split("+") : [written];
  const last = parts.pop()!;
  let modifiers = 0;
  for (const part of parts) {
    const found = Object.hasOwn(MODIFIERS, part.trim().toLowerCase()) ? MODIFIERS[part.trim().toLowerCase()]! : null;
    if (!found) throw new UserError("invalid", `"${written}" is not a key. Write it like cmd+shift+p, escape, enter, down or a.`);
    modifiers |= found.bit;
  }
  const word = last === "Plus" ? "+" : last.trim() || last;
  let key: string;
  let code: string;
  let number: number;
  let text: string | undefined;
  const named = Object.hasOwn(NAMED, word.toLowerCase()) && word.length > 1 ? NAMED[word.toLowerCase()]! : word === " " ? NAMED.space! : null;
  const sign = SIGNS.find(([plain, shifted]) => plain === word || shifted === word);
  if (named) [key, code, number, text] = named;
  else if (/^[a-z]$/i.test(word)) {
    if (/[A-Z]/.test(word) && parts.length === 0) modifiers |= SHIFT;
    key = modifiers & SHIFT ? word.toUpperCase() : word.toLowerCase();
    code = `Key${word.toUpperCase()}`;
    number = word.toUpperCase().charCodeAt(0);
    text = key;
  } else if (sign) {
    if (sign[1] === word) modifiers |= SHIFT;
    [code, number] = [sign[2], sign[3]];
    key = text = modifiers & SHIFT ? sign[1] : sign[0];
  } else throw new UserError("invalid", `"${written}" is not a key. Write it like cmd+shift+p, escape, enter, down or a. To put text into a field: filemark ui type REF TEXT`);
  if (modifiers & (CMD | CTRL | ALT)) text = undefined;
  const has = (["ctrl", "cmd", "alt", "shift"] as const).filter((m) => modifiers & MODIFIERS[m]!.bit).map((m) => MODIFIERS[m]!);
  const shown = /^(Key|Digit)/.test(code) ? code.replace(/^(Key|Digit)/, "") : named ? key.replace("Arrow", "").replace(" ", "Space") : key;
  return { name: [...has.map((m) => m.name), shown].join("+"), chord: [...has.map((m) => m.chord), code].join("+"), key, code, number, ...(text !== undefined && { text }), modifiers, commands: editing(code, modifiers) };
}

/** On a Mac the system, not the page, turns these keys into text editing. */
function editing(code: string, modifiers: number): string[] {
  const mark = modifiers & SHIFT ? "AndModifySelection" : "";
  const cmd = (modifiers & CMD) !== 0;
  const alt = (modifiers & ALT) !== 0;
  if (modifiers & CTRL) return [];
  switch (code) {
    case "ArrowLeft":
      return [`${cmd ? "moveToLeftEndOfLine" : alt ? "moveWordLeft" : "moveLeft"}${mark}`];
    case "ArrowRight":
      return [`${cmd ? "moveToRightEndOfLine" : alt ? "moveWordRight" : "moveRight"}${mark}`];
    case "ArrowUp":
      return [`${cmd ? "moveToBeginningOfDocument" : "moveUp"}${mark}`];
    case "ArrowDown":
      return [`${cmd ? "moveToEndOfDocument" : "moveDown"}${mark}`];
    case "Backspace":
      return [cmd ? "deleteToBeginningOfLine" : alt ? "deleteWordBackward" : "deleteBackward"];
    case "Delete":
      return [alt ? "deleteWordForward" : "deleteForward"];
    case "KeyA":
      return cmd && !mark ? ["selectAll"] : [];
    case "KeyZ":
      return cmd ? [mark ? "redo" : "undo"] : [];
    default:
      return [];
  }
}

const sameChord = (a: string, b: string): boolean => a.split("+").sort().join() === b.split("+").sort().join();

/** Mac menu items that reach past this window, and what to use instead. */
const NOT_FROM_HERE: Record<string, string> = {
  copy: "The clipboard belongs to the person at the Mac. Read the text with: filemark ui snapshot",
  cut: "The clipboard belongs to the person at the Mac. Take text out with: filemark ui press backspace",
  paste: "The clipboard belongs to the person at the Mac. Put text in with: filemark ui type REF TEXT",
  "paste-and-match-style": "The clipboard belongs to the person at the Mac. Put text in with: filemark ui type REF TEXT",
  quit: "Quit with: filemark app quit",
  hide: "Hiding the app is for the person at the Mac.",
  "hide-others": "Hiding other apps is for the person at the Mac.",
  minimize: "Moving windows on the screen is for the person at the Mac.",
  "dev-tools": "Developer tools open with: filemark window devtools",
};

/** The menu item this key belongs to, if any; refuses the ones that reach past the window. */
export function menuItemOf(key: Key): MenuCommand | undefined {
  const item = [...Object.values(MENU_COMMANDS), ...ROLE_MENU_ITEMS].find((c) => c.codes.some((code) => sameChord(code, key.chord)));
  const why = item && Object.hasOwn(NOT_FROM_HERE, item.id) ? NOT_FROM_HERE[item.id] : undefined;
  if (why) throw new UserError("not_supported", `${key.name} was not pressed. ${why}`);
  return item && ROLE_MENU_ITEMS.includes(item) ? undefined : item;
}

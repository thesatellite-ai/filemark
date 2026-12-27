import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SystemKey } from "../shared/contract";
import { HEADLESS_ENV } from "../shared/paths";

/** In headless mode the Mac's keyboard shortcuts are read from this file
 *  instead (a plist, as the Mac keeps it); unset: the Mac takes no keys. */
export const TEST_HOTKEYS_ENV = "FILEMARK_TEST_HOTKEYS";

/** Where the Mac keeps System Settings › Keyboard › Keyboard Shortcuts. */
const HOTKEYS_FILE = join(homedir(), "Library", "Preferences", "com.apple.symbolichotkeys.plist");

/** The Mac's key numbers of the digit keys 1 to 9 (they are not in order). */
const DIGIT_KEYS: Record<number, number> = { 18: 1, 19: 2, 20: 3, 21: 4, 23: 5, 22: 6, 26: 7, 28: 8, 25: 9 };
const SHIFT = 1 << 17;
const CTRL = 1 << 18;
const ALT = 1 << 19;
const CMD = 1 << 20;
/** The shortcut numbers of "Switch to Desktop 1" to 9. */
const DESKTOP_1 = 118;
const DESKTOPS = 9;

interface HotKey {
  enabled?: boolean;
  value?: { parameters?: unknown[] };
}

const readPlist = (file: string): Promise<string> =>
  new Promise((resolve, reject) => {
    // plutil only reads the file; the Mac asks no permission for it.
    execFile("/usr/bin/plutil", ["-convert", "json", "-o", "-", file], { timeout: 3000 }, (err, out) => (err ? reject(err) : resolve(out)));
  });

/**
 * Digit keys the Mac keeps for itself, such as ⌃1 for "Switch to Desktop 1":
 * pressed in Filemark, they never reach it. Written as the settings write
 * keys ("Ctrl+Digit1"). Empty when the list cannot be read.
 */
export function systemDigitKeys(env: NodeJS.ProcessEnv = process.env): Promise<SystemKey[]> {
  const file = env[HEADLESS_ENV] === "1" ? env[TEST_HOTKEYS_ENV] : HOTKEYS_FILE;
  return file && process.platform === "darwin" ? digitKeysIn(file) : Promise.resolve([]);
}

/** The digit keys an enabled shortcut of this plist takes. */
export async function digitKeysIn(file: string): Promise<SystemKey[]> {
  let keys: Record<string, HotKey>;
  try {
    keys = (JSON.parse(await readPlist(file)) as { AppleSymbolicHotKeys?: Record<string, HotKey> }).AppleSymbolicHotKeys ?? {};
  } catch {
    return [];
  }
  return Object.entries(keys).flatMap(([id, key]) => {
    const [, code, mods] = key.value?.parameters ?? [];
    const digit = typeof code === "number" ? DIGIT_KEYS[code] : undefined;
    if (!key.enabled || !digit || typeof mods !== "number") return [];
    const has = (flag: number, name: string): string => (mods & flag ? name : "");
    const number = Number(id) - DESKTOP_1 + 1;
    const name = number >= 1 && number <= DESKTOPS ? `Switch to Desktop ${number}` : "a Mac keyboard shortcut";
    return [{ code: `${has(CTRL, "Ctrl+")}${has(CMD, "Mod+")}${has(ALT, "Alt+")}${has(SHIFT, "Shift+")}Digit${digit}`, name }];
  });
}

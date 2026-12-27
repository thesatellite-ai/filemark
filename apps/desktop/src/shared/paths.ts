import { join } from "node:path";
import type { PageDialog } from "./pageDialogs";

/** Used by the app and the CLI. Kept apart from the contract, which pages import too. */
export const SOCKET_NAME = "filemark.sock";
/** The app's log, next to the socket in the data folder. */
export const LOG_NAME = "filemark.log";
/** Start without taking focus from what the user is doing. */
/** Started by a command that only draws something: no window, no Dock icon, and it ends by itself. */
export const NO_WINDOWS_FLAG = "--no-windows";
export const BACKGROUND_FLAG = "--background";

/** For tests: set to 1, nothing ever appears on screen. */
export const HEADLESS_ENV = "FILEMARK_HEADLESS";
/** What the folder picker answers in headless mode: paths with ":" between them. */
export const TEST_PICK_ENV = "FILEMARK_TEST_PICK";
/** What the page's confirm and prompt answer in headless mode: unset or empty
 *  is Cancel, any other text is OK (and what prompt returns). */
export const TEST_ANSWER_ENV = "FILEMARK_TEST_ANSWER";

/** In headless mode: one JSON line {at, action, value} for each thing that
 *  would have reached the Mac, in the state home. */
export const OUTSIDE_FILE = "outside.jsonl";
/** In headless mode, what goes to the Trash goes here in the state home instead. */
export const TEST_TRASH = "test-trash";
/** In the home: notes on file changes in progress, settled at the next start (main/edit/journal.ts). */
export const JOURNAL_DIR = "journal";
export type OutsideAction = "clipboard" | "browser" | "finder" | "editor" | "full-screen" | "dev-tools" | "error-box" | "notice-box" | "paste" | "context-menu" | "on-screen" | "menu" | "trash" | "terminal" | "open-with" | "share" | "clipboard-image" | PageDialog;

export function stateHome(env: NodeJS.ProcessEnv, home: string): string {
  return env.FILEMARK_HOME || join(home, "Library", "Application Support", "Filemark");
}

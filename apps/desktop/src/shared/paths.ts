import { join } from "node:path";

/** Used by the app and the CLI. Kept apart from the contract, which pages import too. */
export const SOCKET_NAME = "filemark.sock";
/** Start without taking focus from what the user is doing. */
export const BACKGROUND_FLAG = "--background";

/** For tests: set to 1, nothing ever appears on screen. */
export const HEADLESS_ENV = "FILEMARK_HEADLESS";
/** What the folder picker answers in headless mode: paths with ":" between them. */
export const TEST_PICK_ENV = "FILEMARK_TEST_PICK";

export function stateHome(env: NodeJS.ProcessEnv, home: string): string {
  return env.FILEMARK_HOME || join(home, "Library", "Application Support", "Filemark");
}

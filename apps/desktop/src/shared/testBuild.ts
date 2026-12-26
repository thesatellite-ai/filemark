import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { HEADLESS_ENV } from "./paths";

/**
 * A build made for tests (`package.mjs --test-build`) carries this file next
 * to its code. Such a build never touches the person's own Filemark: it
 * stops unless FILEMARK_HOME names another folder, and it never shows a
 * window. The normal build has no such file and is not changed by any of it.
 */
export const TEST_BUILD_FILE = "test-build";

/** Read by a test build only: a stand-in for the real state folder, so tests
 *  can prove the refusal without going near the real one. */
export const TEST_REAL_HOME_ENV = "FILEMARK_TEST_REAL_HOME";

/** Exit code of a refused start. */
export const REFUSED_EXIT = 78;

/** The real path, also for a folder not made yet (its nearest parent that
 *  exists is resolved, so a symlink anywhere above it is seen through). */
function realPathOf(path: string): string {
  const full = resolve(path);
  if (existsSync(full)) return realpathSync(full);
  const parent = dirname(full);
  return parent === full ? full : join(realPathOf(parent), full.slice(parent.length + 1));
}

const isInside = (path: string, folder: string): boolean => {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/** Why a test build may not run with this environment, or null when it may.
 *  `realHome` is the person's own state folder. */
export function testHomeProblem(env: NodeJS.ProcessEnv, realHome: string): string | null {
  const home = env.FILEMARK_HOME;
  if (!home) return "This is a test build of Filemark. It runs only with FILEMARK_HOME set to a test folder.";
  if (isInside(realPathOf(home), realPathOf(realHome))) {
    return `This is a test build of Filemark. FILEMARK_HOME (${home}) is the real Filemark folder or inside it; use a test folder.`;
  }
  return null;
}

/**
 * Run first, before anything else reads or writes. In a test build (the
 * marker file is in `codeDir`): stop with a message when the home is not a
 * test folder, else turn headless mode on. `stop` ends the process.
 */
export function guardTestBuild(codeDir: string, env: NodeJS.ProcessEnv, realHome: string, stop: (message: string) => never): void {
  if (!existsSync(join(codeDir, TEST_BUILD_FILE))) return;
  // A made-up "real" folder (for proving the guard) is checked as well as,
  // never instead of, the real one.
  const extra = env[TEST_REAL_HOME_ENV];
  const problem = testHomeProblem(env, realHome) ?? (extra ? testHomeProblem(env, extra) : null);
  if (problem) stop(problem);
  env[HEADLESS_ENV] = "1";
}

import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Imported first by tests that change files: the Trash, Terminal and the rest
 * are recorded into a scratch home instead of reaching the Mac.
 */
export const testHome = realpathSync(mkdtempSync(join(tmpdir(), "filemark-home-")));
process.env.FILEMARK_HEADLESS = "1";
process.env.FILEMARK_HOME = testHome;

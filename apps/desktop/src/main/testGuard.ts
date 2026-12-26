import { homedir } from "node:os";
import { join } from "node:path";
import { stateHome } from "../shared/paths";
import { guardTestBuild, REFUSED_EXIT } from "../shared/testBuild";

// Imported first by main/index.ts, so it runs before the single-instance lock
// and before anything is read or written. The marker of a test build sits in
// out/, next to out/main/index.cjs.
guardTestBuild(join(__dirname, ".."), process.env, stateHome({}, homedir()), (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(REFUSED_EXIT);
});

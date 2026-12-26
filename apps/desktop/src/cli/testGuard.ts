import { homedir } from "node:os";
import { stateHome } from "../shared/paths";
import { guardTestBuild, REFUSED_EXIT } from "../shared/testBuild";

// Imported first by cli/index.ts, so a test build's command never reaches the
// real app's socket. The marker of a test build sits next to cli.cjs.
guardTestBuild(__dirname, process.env, stateHome({}, homedir()), (message) => {
  process.stderr.write(`${message}\n`);
  process.exit(REFUSED_EXIT);
});

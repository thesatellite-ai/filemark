import assert from "node:assert/strict";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { parseCommandLine, UsageError } from "../src/cli/parse";

/** The UsageError a command line throws. */
function usageError(argv: string[]): UsageError {
  try {
    parseCommandLine(argv);
  } catch (err) {
    if (err instanceof UsageError) return err;
    throw err;
  }
  assert.fail(`"${argv.join(" ")}" was taken`);
}

/** The options a hint suggests, without their dashes. */
const suggested = (message: string): string[] => [...(/Did you mean (.*)\?/.exec(message)?.[1] ?? "").matchAll(/"--([^"]+)"/g)].map((m) => m[1]!);

test("a wrong option names no option of other commands", () => {
  const err = usageError(["tab", "list", "--nope"]);
  assert.equal(err.message, `"tab list" has no option --nope.`);
  assert.equal(err.command, "tab list"); // so the usage and the help pointer follow
});

test("a close option of the typed command is suggested", () => {
  const err = usageError(["tab", "list", "--grop"]);
  assert.deepEqual(suggested(err.message), ["group"]);
  assert.deepEqual(suggested(usageError(["open", "docs/PLAN.md", "--backgrund"]).message), ["background"]);
  assert.deepEqual(suggested(usageError(["tab", "list", "--jsn"]).message), ["json"]);
});

test("every hint for every command names only that command's options", () => {
  for (const spec of allCommands) {
    const own = new Set(["json", "help", ...Object.keys(spec.options ?? {})]);
    // A typo of every option any command has, typed after this command.
    const others = new Set(allCommands.flatMap((s) => Object.keys(s.options ?? {})));
    for (const name of others) {
      const typo = `--${name}x`;
      const words = [...spec.name.split(" "), typo];
      let message = "";
      try {
        parseCommandLine(words);
        continue;
      } catch (err) {
        if (!(err instanceof UsageError)) continue; // a command that fails for another reason
        message = err.message;
      }
      for (const s of suggested(message)) assert.ok(own.has(s), `"${words.join(" ")}" suggests --${s}, which "${spec.name}" does not take`);
    }
  }
});

test("an option of another command is refused with a hint from this one", () => {
  const err = usageError(["tab", "list", "--name", "x"]);
  assert.match(err.message, /^"tab list" has no option --name\./);
  assert.equal(err.command, "tab list");
});

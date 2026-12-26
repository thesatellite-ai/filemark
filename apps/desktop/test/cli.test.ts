import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HELP } from "../src/cli/help";
import { parseCommandLine, UsageError } from "../src/cli/parse";
import type { CliRequest } from "../src/shared/contract";

const here = process.cwd();

function request(...argv: string[]): CliRequest {
  const parsed = parseCommandLine(argv);
  assert.equal(parsed.kind, "request", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "request" }>).request;
}
function text(...argv: string[]): string {
  const parsed = parseCommandLine(argv);
  assert.equal(parsed.kind, "text", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "text" }>).text;
}
const wrong = (message: RegExp, ...argv: string[]): void =>
  assert.throws(() => parseCommandLine(argv), (err) => err instanceof UsageError && message.test(err.message), argv.join(" "));

test("paths become absolute; names stay names", () => {
  assert.deepEqual(request("project", "close"), { cmd: "project.close", project: here });
  assert.deepEqual(request("project", "close", "site"), { cmd: "project.close", project: "site" });
  assert.deepEqual(request("project", "close", "./site"), { cmd: "project.close", project: join(here, "site") });
  assert.deepEqual(request("project", "close", "~"), { cmd: "project.close", project: homedir() });
  assert.deepEqual(request("tab", "close", "a.md"), { cmd: "tab.close", path: join(here, "a.md") });
});

test("a project needs a folder or a name", () => {
  assert.deepEqual(request("project", "add", "--name", "Client work"), { cmd: "project.add", paths: [], name: "Client work", open: true, background: false });
  assert.deepEqual(request("project", "add", "a", "b", "--no-open"), { cmd: "project.add", paths: [join(here, "a"), join(here, "b")], open: false, background: false });
  wrong(/folder, or a name/, "project", "add");
  wrong(/folder, or a name/, "project", "add", "--name", "  ");
});

test("open takes a line or a heading, and opens a folder as a project", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-cli-")));
  mkdirSync(join(root, "docs"));
  writeFileSync(join(root, "odd:7"), "x");
  const open = (path: string, target: object = {}): CliRequest => ({ cmd: "file.open", path, target, background: false });
  assert.deepEqual(request("open", join(root, "a.md:12")), open(join(root, "a.md"), { line: 12 }));
  assert.deepEqual(request("open", join(root, "odd:7")), open(join(root, "odd:7")), "a file that is really named so");
  assert.deepEqual(request("open", join(root, "a.md"), "--heading", "Build order"), open(join(root, "a.md"), { heading: "Build order" }));
  assert.deepEqual(request("open", join(root, "docs"), "--background"), { cmd: "project.add", paths: [join(root, "docs")], open: true, background: true });
  wrong(/start at 1/, "open", join(root, "a.md:0"));
  wrong(/not both/, "open", join(root, "a.md:3"), "--heading", "x");
  wrong(/needs a file/, "open", join(root, "docs"), "--heading", "x");
});

test("search has a limit that must make sense", () => {
  assert.deepEqual(request("search", "build order"), { cmd: "search", project: here, query: "build order", limit: 50 });
  assert.deepEqual(request("search", "x", "--project", "site", "--limit", "5", "--json"), { cmd: "search", project: "site", query: "x", limit: 5 });
  for (const limit of ["0", "2.5", "many"]) wrong(/--limit/, "search", "x", "--limit", limit);
});

test("wrong usage says what is wrong", () => {
  wrong(/Unknown command "frob"/, "frob");
  wrong(/Unknown command "constructor"/, "constructor");
  wrong(/needs one of: list, add, open, close, rename, remove/, "project");
  wrong(/Something is missing/, "project", "remove");
  wrong(/Did not expect "b"/, "tab", "close", "a", "b");
  wrong(/no option --limit/, "files", "--limit", "3");
  wrong(/no option --version/, "files", "--version");
  wrong(/--frob/, "files", "--frob");
  assert.throws(() => parseCommandLine(["files", "--limit", "3"]), { command: "files" });
});

test("help is there for every command, and its examples work", () => {
  assert.match(text(), /Usage: filemark COMMAND/);
  assert.match(text("help", "project", "add"), /^Usage: filemark project add/);
  assert.equal(text("constructor", "--help"), text(), "not a command, though every object has one");
  assert.match(text("folder", "--help"), /folder add[^]*folder remove/);
  assert.equal(text("--version"), __VERSION__);
  for (const [name, { examples }] of Object.entries(HELP)) {
    assert.match(text(...name.split(" "), "-h"), new RegExp(`^Usage: filemark ${name}`));
    for (const example of examples) {
      const words = example.match(/"[^"]*"|\S+/g)!.map((w) => w.replaceAll('"', ""));
      const parsed = parseCommandLine(words.slice(1));
      assert.ok(parsed.kind === "request" && (parsed.command === name || name === "open"), example);
    }
  }
});

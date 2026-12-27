import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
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
  // Help for a word that is no command is wrong usage too, with the nearest command.
  wrong(/No help for "nosuch": there is no such command/, "help", "nosuch");
  wrong(/No help for "serch".*Did you mean "search"/, "help", "serch");
  wrong(/No help for "serch".*Did you mean "search"/, "help", "serch", "--json");
  wrong(/No help for "project nosuch": "project" has list, add/, "help", "project", "nosuch");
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
  wrong(/No help for "constructor": there is no such command/, "constructor", "--help");
  assert.match(text("folder", "--help"), /folder add[^]*folder remove/);
  assert.equal(text("--version"), __VERSION__);
  for (const { name, examples } of allCommands) {
    assert.match(text(...name.split(" "), "-h"), new RegExp(`^Usage: filemark ${name}`));
    for (const example of examples) {
      const words = example.match(/"[^"]*"|\S+/g)!.map((w) => w.replaceAll('"', ""));
      const parsed = parseCommandLine(words.slice(1));
      assert.ok(parsed.kind !== "text" && parsed.command === name, example);
    }
  }
});

test("every command is fully described, and its words are its own", () => {
  const kinds = new Map<string, boolean>();
  const names = new Set<string>();
  for (const spec of allCommands) {
    assert.ok(!names.has(spec.name), `${spec.name} twice`);
    names.add(spec.name);
    assert.ok(spec.summary && !spec.summary.endsWith("."), `${spec.name}: summary`);
    assert.ok(spec.output, `${spec.name}: output`);
    assert.ok(spec.examples.length >= 2, `${spec.name}: two examples`);
    // Both only when the command line answers some forms and the app the rest.
    assert.ok(spec.request || spec.local, `${spec.name}: the app or the command line answers it`);
    for (const [option, o] of Object.entries(spec.options ?? {})) {
      // One kind everywhere, so the words can be split before the command is known.
      const takesValue = o.value !== undefined;
      assert.equal(kinds.get(option) ?? takesValue, takesValue, `--${option} takes a value in one command and not in another`);
      kinds.set(option, takesValue);
    }
  }
});

test("help --json gives every command as data", () => {
  const parsed = parseCommandLine(["help", "--json"]);
  assert.equal(parsed.kind, "data");
  const data = (parsed as Extract<typeof parsed, { kind: "data" }>).data as { name: string; usage: string; options: unknown[] }[];
  assert.equal(data.length, allCommands.length);
  assert.ok(data.every((d) => d.usage.startsWith(`filemark ${d.name}`) && Array.isArray(d.options)));
  const one = parseCommandLine(["open", "--help", "--json"]);
  assert.equal(one.kind === "data" && (one.data as { name: string }).name, "open");
});

test("a wrong word suggests the nearest right one", () => {
  wrong(/Did you mean "search"/, "serch", "x");
  wrong(/Did you mean "list"/, "project", "lst");
  wrong(/Did you mean "--limit"/, "search", "x", "--limt", "3");
});

test("note add takes FILE:LINE as open does, and suggests it for a bare number", () => {
  const plan = join(here, "docs/PLAN.md");
  const note = { cmd: "note.add", path: plan, line: 5, text: "Say who" };
  assert.deepEqual(request("note", "add", "docs/PLAN.md:5", "Say", "who"), note);
  assert.deepEqual(request("note", "add", "docs/PLAN.md", "--line", "5", "Say", "who"), note);
  wrong(/Did you mean: filemark note add docs\/PLAN\.md:5/, "note", "add", "docs/PLAN.md", "5", "Say who");
  wrong(/given twice/, "note", "add", "docs/PLAN.md:5", "--line", "6", "x");
});

test("one rule for exit 1 with ok:true: the help says it, and every command that does it says when", async () => {
  const { EXIT_CODES } = await import("../src/cli/help");
  assert.match(text(), /Exit 1 with ok:true in --json means the command worked and the answer is no, or something was found/);
  assert.ok(text().includes(EXIT_CODES));
  const { allCommands } = await import("../src/cli/commands");
  const saying = allCommands.filter((s) => s.exitCode);
  assert.deepEqual(saying.map((s) => s.name).sort(), ["changes accept", "changes reject", "check", "links check", "review wait"]);
  for (const spec of saying) assert.ok(spec.details?.some((d) => /exits with 1/i.test(d)), spec.name);
  const links = allCommands.find((s) => s.name === "links check")!;
  assert.equal(links.exitCode!({ brokenCount: 2 } as never), 1);
  assert.equal(links.exitCode!({ brokenCount: 0 } as never), 0);
});

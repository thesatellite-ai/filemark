import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { commandHelp } from "../src/cli/help";
import { parseCommandLine } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { withNamedPaths } from "../src/main/namedPaths";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import type { CliRequest } from "../src/shared/contract";

void testHome;

const request = (...argv: string[]): unknown => {
  const parsed = parseCommandLine(argv);
  assert.equal(parsed.kind, "request", argv.join(" "));
  return (parsed as { request: unknown }).request;
};

test("a project can be named by its word or with --project, in every command that takes the word", () => {
  const taking = allCommands.filter((c) => c.args?.some((a) => a.name === "PROJECT"));
  assert.ok(taking.length > 15, `${taking.length}`);
  for (const c of taking) assert.match(commandHelp(c), /--project/, c.name);
  assert.deepEqual(request("files", "--project", "Site"), request("files", "Site"));
  assert.deepEqual(request("tasks", "--project", "Site", "--filter", "is:open"), request("tasks", "Site", "--filter", "is:open"));
  // The word is the first of two here: the name stays the second.
  assert.deepEqual(request("project", "rename", "--project", "Site", "Garden"), request("project", "rename", "Site", "Garden"));
  assert.throws(() => request("files", "Site", "--project", "Other"), /given twice: as "Site" and with --project "Other"/);
});

test("the project typed as a word where an option is needed: the message shows the option", () => {
  assert.throws(() => request("search", "tulips", "Site"), /Did not expect "Site"\. To name a project: --project Site/);
  assert.throws(() => request("search", "tulips", "My site"), /--project "My site"/);
  assert.throws(() => request("search", "tulips", "Site", "--project", "Site"), /Did not expect "Site"/);
});

function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-names-")));
  const folder = (rel: string, ...files: string[]): string => {
    mkdirSync(join(root, rel), { recursive: true });
    for (const f of files) {
      mkdirSync(join(root, rel, f, ".."), { recursive: true });
      writeFileSync(join(root, rel, f), `# ${f}\n`);
    }
    return join(root, rel);
  };
  // As Filemark keeps a folder from GitHub: deep in its own data.
  const guides = folder("home/github/acme/guides", "intro.md", "how/to.md");
  const site = folder("site", "plan.md");
  const other = folder("other/guides", "intro.md");
  const work = folder("work");
  const state = new AppState(join(root, "home"));
  const mine = state.addProject([site, guides], "Site");
  const windows = { all: () => [], isOpen: () => false, forProject: () => undefined, focused: () => undefined, fileListeners: new Set(), updateTitle() {}, broadcast() {} };
  const commands = new Commands(state, windows as unknown as WindowManager);
  const asked = (typedIn: string, r: object): Record<string, unknown> => withNamedPaths(commands, r as CliRequest, typedIn) as unknown as Record<string, unknown>;
  return { state, commands, mine, guides, site, other, work, asked };
}

test("a file of a folder by the folder's name in the sidebar", () => {
  const { state, guides, site, other, work, asked } = setUp();
  assert.equal(asked(work, { cmd: "file.open", path: join(work, "guides/intro.md") }).path, join(guides, "intro.md"));
  assert.equal(asked(work, { cmd: "file.text", path: join(work, "Guides/how/to.md") }).path, join(guides, "how/to.md"), "any capitals");
  assert.deepEqual(asked(work, { cmd: "check.run", project: null, path: join(work, "guides") }).path, guides, "check takes the folder too");
  // Nothing by that name: as typed, and the command says what is wrong.
  assert.equal(asked(work, { cmd: "file.text", path: join(work, "guides/none.md") }).path, join(work, "guides/none.md"));
  // What is really there wins.
  mkdirSync(join(work, "guides"));
  writeFileSync(join(work, "guides/intro.md"), "# Mine\n");
  assert.equal(asked(work, { cmd: "file.open", path: join(work, "guides/intro.md") }).path, join(work, "guides/intro.md"));
  // To be made, not found.
  assert.equal(asked(work, { cmd: "file.new", path: join(work, "guides/how/to.md") }).path, join(work, "guides/how/to.md"));

  state.addProject([other], "Second");
  const typed = join(site, "guides/intro.md");
  assert.equal(asked(site, { cmd: "file.open", path: typed }).path, join(guides, "intro.md"), "the project it runs in comes first");
  const away = join(site, "..");
  assert.throws(() => asked(away, { cmd: "file.open", path: join(away, "guides/intro.md") }), (e: Error) => e.message.includes(join(guides, "intro.md")) && e.message.includes(join(other, "intro.md")) && /more than one file/.test(e.message));
  assert.equal(asked(away, { cmd: "file.open", project: "Second", path: join(away, "guides/intro.md") }).path, join(other, "intro.md"), "--project settles it");
});

test("a command that changes files never guesses", () => {
  const { guides, work, asked } = setUp();
  for (const cmd of ["file.rename", "file.move", "file.delete", "file.write", "changes.decide"]) {
    assert.throws(() => asked(work, { cmd, path: join(work, "guides/intro.md"), paths: [join(work, "guides/intro.md")] }), (e: Error) => /give its full path/.test(e.message) && e.message.includes(join(guides, "intro.md")), cmd);
  }
});

test("a project's name typed as a file or a folder", async () => {
  const { commands, work } = setUp();
  await assert.rejects(commands.run({ cmd: "check.run", project: null, path: join(work, "Site") } as unknown as CliRequest), /Site is a project: name it with --project "?Site/);
  await assert.rejects(commands.run({ cmd: "file.text", path: join(work, "site") } as unknown as CliRequest), /Site is a project/);
  await assert.rejects(commands.run(request("project", "add", join(work, "Garden plan"), "--no-open") as CliRequest), /Folder not found: .*\n.*filemark project add --name 'Garden plan'/);
});

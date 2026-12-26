import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCommandLine, UsageError } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { AppState } from "../src/main/state";
import { addGroup, emptySession, lockGroup, recordShown, switchGroup } from "../src/main/tabGroups";
import type { CliRequest, FileAddress, ProjectSession } from "../src/shared/contract";
import type { WindowManager } from "../src/main/windows";

const request = (...argv: string[]): CliRequest => {
  const parsed = parseCommandLine(argv);
  assert.equal(parsed.kind, "request", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "request" }>).request;
};
const wrong = (message: RegExp, ...argv: string[]): void =>
  assert.throws(() => parseCommandLine(argv), (err) => err instanceof UsageError && message.test(err.message), argv.join(" "));

test("view scroll takes a word, a line or a heading, on either side", () => {
  const to = (...words: string[]) => (request("view", "scroll", ...words, "--project", "site") as Extract<CliRequest, { cmd: "view.scroll" }>).to;
  assert.deepEqual(to("top"), { kind: "top" });
  assert.deepEqual(to("Page-Down"), { kind: "page-down" });
  assert.deepEqual(to("85"), { kind: "line", line: 85 });
  assert.deepEqual(to("Open", "questions"), { kind: "heading", heading: "Open questions" });
  // A leading # makes a word a heading's text.
  assert.deepEqual(to("#top"), { kind: "heading", heading: "top" });
  assert.deepEqual(request("view", "scroll", "bottom", "--side", "--project", "site"), { cmd: "view.scroll", project: "site", other: true, to: { kind: "bottom" } });
  wrong(/Something is missing: WHERE/, "view", "scroll");
  wrong(/Say where to scroll/, "view", "scroll", "#");
});

test("view show asks for the other side only with --side", () => {
  assert.deepEqual(request("view", "show", "--project", "site"), { cmd: "view.show", project: "site" });
  assert.deepEqual(request("view", "show", "--side", "--project", "site"), { cmd: "view.show", project: "site", other: true });
});

const f = (relPath: string): FileAddress => ({ folderId: "f1", relPath });
const show = (s: ProjectSession, tabs: FileAddress[]): void => void recordShown(s, s.group, { tabs, active: tabs[0] ?? null, pinned: [], preview: null, scroll: {} });

test("opening a locked group says when its saved tabs came back", () => {
  const s = emptySession();
  const g = addGroup(s, "Plans", { tabs: [f("a.md")], active: f("a.md"), pinned: [], preview: null });
  lockGroup(s, g, true);
  // Left as it is: nothing to put back.
  assert.deepEqual(switchGroup(s, g.id), { savedTabsBack: false });
  assert.deepEqual(switchGroup(s, "default"), { savedTabsBack: false });
  assert.deepEqual(switchGroup(s, g.id), { savedTabsBack: false });
  // Changed while shown: the saved tabs come back, once.
  show(s, [f("a.md"), f("b.md")]);
  switchGroup(s, "default");
  assert.deepEqual(switchGroup(s, g.id), { savedTabsBack: true });
  assert.deepEqual(s.tabs, [f("a.md")]);
  switchGroup(s, "default");
  assert.deepEqual(switchGroup(s, g.id), { savedTabsBack: false });
  assert.equal(switchGroup(s, g.id), false);
});

test("from a folder in no project, the hint names --project before project add", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));
  const docs = join(home, "docs");
  mkdirSync(docs);
  const state = new AppState(home);
  state.addProject([docs], "Site");
  const commands = new Commands(state, {} as WindowManager);
  assert.throws(
    () => commands.find(join(home, "elsewhere")),
    (err: Error) => /Name one with --project NAME.*\n {2}Site {2}.*docs\nOr make this folder a project: filemark project add/s.test(err.message),
  );
  assert.throws(() => commands.find("Nope"), /No project matches "Nope"\. See: filemark project list/);
  assert.throws(() => commands.find("Sitte"), /No project matches "Sitte"\. Did you mean "Site"\? See: filemark project list/);
});

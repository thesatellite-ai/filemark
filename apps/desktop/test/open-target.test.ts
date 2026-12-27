import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCommandLine, specOf } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { lineCount } from "../src/main/commands/core";
import { AppState } from "../src/main/state";
import type { OpenTarget } from "../src/shared/contract";
import type { WindowManager } from "../src/main/windows";

const render = (command: string, data: unknown): string => specOf(command)!.render(data as never);

/** A project "Site" with a 9-line file, and a window that records what it was asked to show. */
function setup() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));
  const docs = join(home, "docs");
  mkdirSync(docs);
  const file = join(docs, "FAQ.md");
  writeFileSync(file, `# FAQ\n\n${Array.from({ length: 6 }, (_, i) => `line ${i + 3}`).join("\n")}\n## Last\n`);
  const state = new AppState(home);
  state.addProject([docs], "Site");
  const sent: OpenTarget[] = [];
  const windows = {
    openProject: () => ({ send: (m: { target: OpenTarget }) => void sent.push(m.target) }),
    isOpen: () => false,
  } as unknown as WindowManager;
  return { home, docs, file, commands: new Commands(state, windows), sent };
}

test("lines are counted as an editor numbers them", () => {
  assert.equal(lineCount(""), 0);
  assert.equal(lineCount("a"), 1);
  assert.equal(lineCount("a\n"), 1);
  assert.equal(lineCount("a\nb"), 2);
  assert.equal(lineCount("a\n\n"), 2);
});

test("open past the last line still opens, at the last line, and says so", async () => {
  const { file, commands, sent } = setup();
  const answer = (await commands.run({ cmd: "file.open", path: file, target: { line: 999 }, background: true })) as { target: OpenTarget; missed?: { line: number; lines: number } };
  assert.deepEqual(answer.missed, { line: 999, lines: 9 });
  assert.equal(answer.target.line, 9);
  assert.deepEqual(sent, [{ line: 9 }]);
  assert.match(render("open", answer), /Line 999 is not in the file, which has 9 lines: it shows the last line\./);
  // A line that is there: no missed field, as before.
  const fine = (await commands.run({ cmd: "file.open", path: file, target: { line: 9 }, background: true })) as Record<string, unknown>;
  assert.equal("missed" in fine, false);
  assert.doesNotMatch(render("open", fine), /not in the file/);
});

test("open with an unknown heading opens at the top and still fails as documented", async () => {
  const { file, commands, sent } = setup();
  await assert.rejects(
    commands.run({ cmd: "file.open", path: file, target: { heading: "Nope" }, background: true }),
    (err: Error & { code?: string }) => err.code === "not_found" && /No heading "Nope" in .*FAQ\.md\. It opened at the top\. Headings:\n {2}FAQ\n {2}Last/.test(err.message),
  );
  assert.deepEqual(sent, [{}]);
  const found = (await commands.run({ cmd: "file.open", path: file, target: { heading: "last" }, background: true })) as { target: OpenTarget };
  assert.deepEqual(found.target, { heading: "Last", line: 9 });
});

test("a file in no project: the hint adds its own folder without opening it, never one above projects", () => {
  const { home, docs, commands } = setup();
  const stray = join(home, "notes");
  mkdirSync(stray);
  assert.throws(() => commands.locate(join(stray, "a.md")), (err: Error) => err.message.endsWith(`Add its folder first: filemark project add ${stray} --no-open`));
  // The home folder holds the project's folder: adding it would overlap Site.
  assert.throws(
    () => commands.locate(join(home, "loose.md")),
    (err: Error) => err.message.includes(`${home} holds the folders of other projects (Site)`) && !err.message.includes(`project add ${home}`) && err.message.includes("project add FOLDER --no-open"),
  );
  // The same check for a folder the command ran in.
  assert.throws(() => commands.find(home), /holds the folders of other projects \(Site\)/);
  assert.throws(() => commands.find(stray), /Or make this folder a project: filemark project add .*notes --no-open/);
  void docs;
});

test("app data-folder and status are answered without starting the app", () => {
  const data = parseCommandLine(["app", "data-folder"]);
  assert.equal(data.kind, "data");
  const folder = (data as { data: { path: string; log: string; shown: boolean } }).data;
  assert.equal(folder.log, join(folder.path, "filemark.log"));
  assert.equal(folder.shown, false);
  // Showing it in Finder is work for the app.
  assert.equal(parseCommandLine(["app", "data-folder", "--show"]).kind, "request");
  assert.match(render("status", { running: false, log: "/x/filemark.log" }), /^Filemark is not running\.\nLog: \/x\/filemark\.log$/);
  assert.equal(render("app quit", { quitting: false }), "Filemark is not running.");
  // Both answer this way when the app is not running, instead of starting it.
  const status = specOf("status")!.notRunning!() as { running: boolean; log: string; settings: { path: string } };
  assert.deepEqual([status.running, status.log, status.settings.path], [false, folder.log, join(folder.path, "settings.jsonc")]);
  assert.deepEqual(specOf("app quit")!.notRunning!(), { quitting: false });
});

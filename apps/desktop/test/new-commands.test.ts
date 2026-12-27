import "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { CommandFailed } from "../src/cli/args";
import { allCommands } from "../src/cli/commands";
import { parseCommandLine, UsageError } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { UserError } from "../src/main/errors";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import type { CliRequest } from "../src/shared/contract";

// The commands added so that everything the window does by mouse has one: how
// the sides share the width, one folder of the sidebar, its lists and width,
// links from GitHub that are on their way, and the guides.

const request = (...argv: string[]): CliRequest => {
  const parsed = parseCommandLine(argv);
  assert.equal(parsed.kind, "request", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "request" }>).request;
};
const wrong = (message: RegExp, ...argv: string[]): void => assert.throws(() => parseCommandLine(argv), (e) => e instanceof UsageError && message.test(e.message), argv.join(" "));

test("they parse to what the app is asked", () => {
  assert.deepEqual(request("side", "share", "60%", "--project", "site"), { cmd: "side.change", project: "site", action: { kind: "share", percent: 60 } });
  wrong(/PERCENT/, "side", "share", "wide");
  assert.deepEqual(request("folder", "collapse", "docs", "--project", "site"), { cmd: "folder.expand", project: "site", path: "docs", open: false });
  assert.deepEqual(request("view", "set", "sidebar-width", "300", "--project", "site"), { cmd: "view.set", project: "site", name: "sidebar-width", value: "300" });
  assert.deepEqual(request("view", "set", "recent-list", "off", "--project", "site"), { cmd: "view.set", project: "site", name: "recent-list", value: "off" });
  assert.deepEqual(request("github", "retry", "2"), { cmd: "github.job", job: "2", action: "retry" });
});

test("folder expand finds the folder by path, by name and inside another", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-new-")));
  const site = join(root, "site");
  mkdirSync(join(site, "docs/deep"), { recursive: true });
  writeFileSync(join(site, "docs/deep/a.md"), "# A\n");
  const state = new AppState(join(root, "home"));
  const project = state.addProject([site], "Site");
  const asked: unknown[] = [];
  const window = { request: async (q: unknown) => (asked.push(q), { ok: true, data: null }), send() {} };
  const windows = { all: () => [], isOpen: () => true, forProject: () => window, focused: () => undefined, fileListeners: new Set(), updateTitle() {}, broadcast() {} } as unknown as WindowManager;
  const c = new Commands(state, windows);
  const folderId = project.folders[0]!.id;
  const expand = (path: string, open = true) => c.run({ cmd: "folder.expand", project: "Site", path, open });
  assert.deepEqual(await expand(join(site, "docs/deep")), { project: "Site", path: join(site, "docs/deep"), open: true });
  await expand(site, false);
  await expand("site");
  assert.deepEqual(asked, [
    { ask: "folder.expand", folderId, dir: "docs/deep", open: true },
    { ask: "folder.expand", folderId, dir: "", open: false },
    { ask: "folder.expand", folderId, dir: "", open: true },
  ]);
  await assert.rejects(expand(join(site, "nothing")), (e) => e instanceof UserError && e.code === "not_found");
});

test("guide list and guide show answer without the app", () => {
  const ask = (...argv: string[]): { data: never; text: string } => {
    const parsed = parseCommandLine(argv);
    assert.equal(parsed.kind, "data", argv.join(" "));
    const { command, data } = parsed as Extract<typeof parsed, { kind: "data" }>;
    return { data: data as never, text: allCommands.find((c) => c.name === command)!.render(data as never) };
  };
  const all = ask("guide", "list");
  assert.ok((all.data as unknown[]).length >= 12);
  assert.match(all.text, /^getting-started {2}Get started$/m);
  assert.deepEqual((ask("guide", "list", "lock", "group").data as { name: string }[])[0]!.name, "tabs-groups-and-sides");
  assert.match(ask("guide", "list", "zeppelin").text, /No guide fits/);
  assert.match(ask("guide", "show", "github").text, /^# Folders from GitHub\n/);
  const part = ask("guide", "show", "github#add-from-a-link").text;
  assert.match(part, /^## Add from a link\n/);
  assert.doesNotMatch(part, /Keep it up to date/);
  const refused = (argv: string[], message: RegExp): void => assert.throws(() => parseCommandLine(argv), (e) => e instanceof CommandFailed && e.code === "not_found" && message.test(e.message));
  refused(["guide", "show", "githib"], /Did you mean "github"\?/);
  refused(["guide", "show", "github#nowhere"], /has no heading "nowhere"/);
});

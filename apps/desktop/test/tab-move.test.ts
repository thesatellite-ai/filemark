import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCommandLine, specOf } from "../src/cli/parse";
import type { CommandContext } from "../src/main/commands/handlers";
import { groupsHandlers, type TabsData } from "../src/main/commands/groups";
import { foldersContaining } from "../src/main/match";
import { AppState } from "../src/main/state";
import { addGroup } from "../src/main/tabGroups";
import type { Project } from "../src/shared/contract";
import type { GroupRequest } from "../src/shared/requests/groups";

/** A project with a closed window: the session is the truth. */
function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-tab-move-")));
  const state = new AppState(join(root, "state"));
  const project = state.addProject([join(root, "site")], "Site");
  const folder = project.folders[0]!;
  mkdirSync(folder.path, { recursive: true });
  for (const name of ["a.md", "b.md", "HOME.md"]) writeFileSync(join(folder.path, name), `# ${name}\n`);
  const ctx = {
    state,
    find: () => project,
    locate(path: string) {
      const m = foldersContaining([project], path).find((x) => x.relPath !== "")!;
      return { project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    pathOf: (_p: Project, file: { relPath: string }) => join(folder.path, file.relPath),
    windows: { isOpen: () => false, forProject: () => undefined, updateTitle() {} },
  } as unknown as CommandContext;
  const run = <T>(r: GroupRequest): Promise<T> =>
    Promise.resolve((groupsHandlers as unknown as Record<string, (r: GroupRequest, c: CommandContext) => T | Promise<T>>)[r.cmd]!(r, ctx));
  const file = (relPath: string) => ({ folderId: folder.id, relPath });
  return { run, at: (rel: string) => join(folder.path, rel), session: () => state.session(project.id).value, file };
}

const names = (d: TabsData) => d.tabs.map((t) => t.path.split("/").pop());

test("tab move --from-group moves between two groups that are not shown, and the view stays", async () => {
  const { run, at, session, file } = setUp();
  const s = session();
  s.tabs = [file("a.md")];
  s.active = s.tabs[0]!;
  addGroup(s, "Release", { tabs: [file("HOME.md"), file("b.md")], active: file("b.md"), pinned: [], preview: null });
  addGroup(s, "Helpdesk", { tabs: [file("a.md")], active: file("a.md"), pinned: [], preview: null });
  const shownBefore = s.group;
  const data = await run<TabsData & { from: TabsData }>({ cmd: "tab.move", path: at("HOME.md"), project: "Site", from: "Release", group: "Helpdesk" });
  assert.equal(data.group.name, "Helpdesk");
  assert.deepEqual(names(data), ["a.md", "HOME.md"]);
  assert.equal(data.from.group.name, "Release");
  assert.deepEqual(names(data.from), ["b.md"]);
  assert.equal(session().group, shownBefore, "the shown group stays");
  assert.deepEqual(session().tabs, [file("a.md")], "the shown tabs stay");
  // The answer as text names both groups.
  const text = specOf("tab move")!.render(data as never);
  assert.match(text, /^Helpdesk:\n.*a\.md\n.*HOME\.md\nRelease:\n.*b\.md$/);
  // --from-group also works with --position, inside a group that is not shown.
  const moved = await run<TabsData>({ cmd: "tab.move", path: at("HOME.md"), project: "Site", from: "Helpdesk", position: 1 });
  assert.deepEqual(names(moved), ["HOME.md", "a.md"]);
  // A file that is not a tab of --from-group is refused.
  await assert.rejects(run({ cmd: "tab.move", path: at("a.md"), project: "Site", from: "Release", group: "Helpdesk" }));
});

test("a pinned or preview tab moved out of a hidden group leaves no mark there", async () => {
  const { run, at, session, file } = setUp();
  const s = session();
  s.tabs = [file("a.md")];
  s.active = s.tabs[0]!;
  const release = addGroup(s, "Release", { tabs: [file("HOME.md"), file("b.md")], active: file("HOME.md"), pinned: [file("HOME.md")], preview: file("b.md") });
  addGroup(s, "Helpdesk", { tabs: [], active: null, pinned: [], preview: null });
  await run({ cmd: "tab.move", path: at("HOME.md"), project: "Site", from: "Release", group: "Helpdesk" });
  assert.deepEqual(release.pinned, []);
  assert.equal(release.active?.relPath, "b.md");
  await run({ cmd: "tab.move", path: at("b.md"), project: "Site", from: "Release", group: "Helpdesk" });
  assert.equal(release.preview, null);
  assert.deepEqual(release.tabs, []);
});

test("tab move takes --from-group GROUP", () => {
  const parsed = parseCommandLine(["tab", "move", "/x/HOME.md", "--from-group", "Release", "--group", "Helpdesk", "--project", "Site"]);
  assert.equal(parsed.kind, "request");
  assert.deepEqual((parsed as { request: unknown }).request, { cmd: "tab.move", path: "/x/HOME.md", group: "Helpdesk", from: "Release", project: "Site" });
});

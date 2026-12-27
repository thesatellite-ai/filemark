import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CommandContext } from "../src/main/commands/handlers";
import { groupsHandlers, type GroupsData, type ListedTab, type TabsData } from "../src/main/commands/groups";
import { foldersContaining } from "../src/main/match";
import { AppState } from "../src/main/state";
import { addGroup, switchGroup } from "../src/main/tabGroups";
import type { Project } from "../src/shared/contract";
import type { GroupRequest } from "../src/shared/requests/groups";

/** A project with one folder and a closed window: the session is the truth. */
function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-tab-add-")));
  const state = new AppState(join(root, "state"));
  const project = state.addProject([join(root, "site")], "Site");
  const folder = project.folders[0]!;
  mkdirSync(folder.path, { recursive: true });
  for (const name of ["a.md", "b.md", "SUMMARY.md"]) writeFileSync(join(folder.path, name), `# ${name}\n`);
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
  const at = (rel: string) => join(folder.path, rel);
  const session = () => state.session(project.id).value;
  return { run, at, session, folderId: folder.id };
}

test("tab add adds a tab at the end without changing what is shown", async () => {
  const { run, at, session, folderId } = setUp();
  const s = session();
  s.tabs = [{ folderId, relPath: "a.md" }, { folderId, relPath: "b.md" }];
  s.active = s.tabs[1]!;
  const data = await run<TabsData>({ cmd: "tab.add", path: at("SUMMARY.md"), project: "Site" });
  assert.deepEqual(data.tabs.map((t) => [t.path.split("/").pop(), t.active]), [["a.md", false], ["b.md", true], ["SUMMARY.md", false]]);
  assert.equal(session().active?.relPath, "b.md", "the shown file stays");
  // Again: no second tab.
  const again = await run<TabsData>({ cmd: "tab.add", path: at("SUMMARY.md"), project: "Site" });
  assert.equal(again.tabs.length, 3);
  // A file that is not there is refused.
  await assert.rejects(run({ cmd: "tab.add", path: at("GONE.md"), project: "Site" }), /There is no file/);
});

test("tab add --group puts it in that group and does not switch to it", async () => {
  const { run, at, session, folderId } = setUp();
  const s = session();
  s.tabs = [{ folderId, relPath: "a.md" }];
  s.active = s.tabs[0]!;
  const later = addGroup(s, "Later", { tabs: [], active: null, pinned: [], preview: null });
  const shownBefore = s.group;
  const data = await run<TabsData>({ cmd: "tab.add", path: at("SUMMARY.md"), group: "Later" });
  assert.equal(data.group.name, "Later");
  assert.deepEqual(data.tabs.map((t) => t.path.split("/").pop()), ["SUMMARY.md"]);
  assert.equal(session().group, shownBefore, "the shown group stays");
  assert.deepEqual(session().tabs.map((t) => t.relPath), ["a.md"]);
  assert.equal(later.tabs.length, 1);
});

test("group save says it saved; tab list names the group and the side", async () => {
  const { run, session, folderId } = setUp();
  const s = session();
  addGroup(s, "Review", { tabs: [{ folderId, relPath: "r.md" }], active: { folderId, relPath: "r.md" }, pinned: [], preview: null });
  switchGroup(s, s.groups[1]!.id);
  const saved = await run<GroupsData & { saved: boolean }>({ cmd: "group.save", project: "Site" });
  assert.equal(saved.saved, true);
  const one = await run<ListedTab[]>({ cmd: "tab.list", project: "Site" });
  assert.deepEqual(one.map((t) => [t.group, t.side]), [["Review", null]]);
  session().split = { side: "right", ratio: 0.5, other: { tabs: [], active: null, pinned: [], preview: null, scroll: {} } } as never;
  const split = await run<ListedTab[]>({ cmd: "tab.list", project: "Site" });
  assert.deepEqual(split.map((t) => [t.group, t.side]), [["Review", "right"]]);
});

test("side by side: group list and tab list count and list both sides, saying which side", async () => {
  const { run, session, folderId } = setUp();
  const s = session();
  s.tabs = [{ folderId, relPath: "a.md" }];
  s.active = s.tabs[0]!;
  s.split = { side: "left", ratio: 0.5, other: { tabs: [{ folderId, relPath: "b.md" }, { folderId, relPath: "SUMMARY.md" }], active: { folderId, relPath: "b.md" }, pinned: [], preview: null, scroll: {} } } as never;
  const groups = await run<GroupsData>({ cmd: "group.list", project: "Site" });
  assert.equal(groups.groups[0]!.tabs, 3, "both sides count");
  assert.deepEqual(groups.groups[0]!.sides, { left: 1, right: 2 });
  const listed = await run<ListedTab[]>({ cmd: "tab.list", project: "Site" });
  assert.deepEqual(listed.map((t) => [t.path?.split("/").pop(), t.side]), [["a.md", "left"], ["b.md", "right"], ["SUMMARY.md", "right"]]);
  // With the right side active, the left side is still listed first.
  session().split = { ...session().split!, side: "right" } as never;
  const flipped = await run<ListedTab[]>({ cmd: "tab.list", project: "Site" });
  assert.deepEqual(flipped.map((t) => t.side), ["left", "left", "right"]);
});

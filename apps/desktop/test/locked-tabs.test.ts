import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { specOf } from "../src/cli/parse";
import type { CommandContext } from "../src/main/commands/handlers";
import { groupsHandlers, type TabsData } from "../src/main/commands/groups";
import { foldersContaining } from "../src/main/match";
import { AppState } from "../src/main/state";
import { addGroup, changeTabs, findGroup, lockGroup, setTabs, switchGroup } from "../src/main/tabGroups";
import type { Project } from "../src/shared/contract";
import type { GroupRequest, GroupWindowRequest } from "../src/shared/requests/groups";

/** A project with a locked group "Review" (a.md) next to Default (b.md). The
 *  window is open or closed as `open` says; when open it makes tab changes the
 *  way the real window does. */
function setUp(open: boolean) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-locked-tabs-")));
  const state = new AppState(join(root, "state"));
  const project = state.addProject([join(root, "site")], "Site");
  const folder = project.folders[0]!;
  mkdirSync(folder.path, { recursive: true });
  for (const name of ["a.md", "b.md", "NEW.md"]) writeFileSync(join(folder.path, name), `# ${name}\n`);
  const file = (relPath: string) => ({ folderId: folder.id, relPath });
  const session = () => state.session(project.id).value;
  const ctx = {
    state,
    find: () => project,
    locate(path: string) {
      const m = foldersContaining([project], path).find((x) => x.relPath !== "")!;
      return { project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    pathOf: (_p: Project, f: { relPath: string }) => join(folder.path, f.relPath),
    windows: { isOpen: () => open, forProject: () => undefined, updateTitle() {} },
    async ask(_p: Project, a: GroupWindowRequest) {
      if (a.ask !== "tabs.change") throw new Error(`unexpected ask ${a.ask}`);
      const s = session();
      const g = findGroup(s, a.group);
      setTabs(s, g, changeTabs(s, g, a.op));
      return null;
    },
  } as unknown as CommandContext;
  const s = session();
  s.tabs = [file("b.md")];
  s.active = s.tabs[0]!;
  const review = addGroup(s, "Review", { tabs: [file("a.md")], active: file("a.md"), pinned: [], preview: null });
  lockGroup(s, review, true);
  const run = <T>(r: GroupRequest): Promise<T> =>
    Promise.resolve((groupsHandlers as unknown as Record<string, (r: GroupRequest, c: CommandContext) => T | Promise<T>>)[r.cmd]!(r, ctx));
  return { run, at: (rel: string) => join(folder.path, rel), session, review, file };
}

const savedNames = (g: { tabs: { relPath: string }[] }) => g.tabs.map((t) => t.relPath);

test("a locked group that is not shown is never changed from outside", async () => {
  const { run, at, review } = setUp(true);
  const hint = /Review is locked.*First run: filemark group open 2 --project Site\. Make the change, then run: filemark group save --project Site$/;
  await assert.rejects(run({ cmd: "tab.add", path: at("NEW.md"), group: "Review" }), hint);
  await assert.rejects(run({ cmd: "tab.copy", path: at("NEW.md"), group: "Review" }), hint);
  await assert.rejects(run({ cmd: "tab.move", path: at("b.md"), group: "Review" }), hint);
  // Taking a tab out, or moving it inside, would change the saved tabs too.
  await assert.rejects(run({ cmd: "tab.move", path: at("a.md"), from: "Review", group: "Default" }), hint);
  await assert.rejects(run({ cmd: "tab.move", path: at("a.md"), from: "Review", position: 1 }), hint);
  assert.deepEqual(savedNames(review), ["a.md"], "the saved tabs stay");
});

test("a locked group shown with the window closed is refused: the window would put its saved tabs back", async () => {
  const { run, at, session, review } = setUp(false);
  switchGroup(session(), review.id);
  await assert.rejects(
    run({ cmd: "tab.add", path: at("NEW.md") }),
    /Review is locked.*First run: filemark project open Site --background\. Make the change, then run: filemark group save --project Site$/,
  );
  assert.deepEqual(savedNames(session()), ["a.md"]);
  assert.deepEqual(savedNames(review), ["a.md"]);
});

test("a locked group the window shows takes the tab as an unsaved change, and says so", async () => {
  const { run, at, session, review } = setUp(true);
  switchGroup(session(), review.id);
  const data = await run<TabsData>({ cmd: "tab.add", path: at("NEW.md"), project: "Site" });
  assert.deepEqual(data.tabs.map((t) => t.path.split("/").pop()), ["a.md", "NEW.md"]);
  assert.equal(data.unsaved, true);
  assert.deepEqual(savedNames(review), ["a.md"], "not saved yet");
  assert.match(specOf("tab add")!.render(data as never), /\nNot saved: Review is locked .* To keep these tabs: filemark group save$/);
  // Moving it out of the shown locked group is allowed too, and still unsaved until saved.
  const moved = await run<TabsData & { from: TabsData }>({ cmd: "tab.move", path: at("NEW.md"), group: "Default" });
  assert.equal(moved.unsaved, false, "Default is not locked");
  assert.equal(moved.from.unsaved, false, "back to its saved tabs");
  // An unlocked group never says it.
  const plain = await run<TabsData>({ cmd: "tab.add", path: at("NEW.md"), group: "Default" });
  assert.equal(plain.unsaved, false);
  assert.doesNotMatch(specOf("tab add")!.render(plain as never), /Not saved/);
});

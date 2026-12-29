import assert from "node:assert/strict";
import { test } from "node:test";
import { addGroup, dropFolder, emptySession, knownSplit, lockGroup, readSession, recordShown, reopenShown, saveShownTabs, shownGroup, switchGroup, writeSession } from "../src/main/tabGroups";
import type { FileAddress, ProjectSession, Split } from "../src/shared/contract";

const f = (relPath: string, folderId = "f1"): FileAddress => ({ folderId, relPath });
const pane = (tabs: FileAddress[], preview: FileAddress | null = null): Split["other"] => ({ tabs, active: tabs[0] ?? null, pinned: [], preview, scroll: {} });
const split = (tabs: FileAddress[], preview: FileAddress | null = null): Split => ({ other: pane(tabs, preview), side: "left", ratio: 0.5 });
const show = (s: ProjectSession, tabs: FileAddress[], other?: Split): boolean =>
  recordShown(s, s.group, { tabs, active: tabs[0] ?? null, pinned: [], preview: null, scroll: {}, ...(other ? { split: other } : {}) });
// Read through a function, so an earlier check does not narrow the type.
const second = (s: ProjectSession): Split | undefined => s.split;
const roundTrip = (s: ProjectSession): ProjectSession => readSession(JSON.parse(JSON.stringify(writeSession(s))))!;

test("a session without a second pane reads and writes as before", () => {
  const old = { tabs: [f("a.md")], active: f("a.md"), scroll: {} };
  const s = readSession(old)!;
  assert.equal(s.split, undefined);
  assert.equal("split" in (writeSession(s) as object), false);
  show(s, [f("b.md")]);
  assert.equal("split" in (writeSession(s) as object), false);
});

test("the second pane survives a restart, the same file on both sides too", () => {
  const s = emptySession();
  show(s, [f("a.md")], split([f("a.md"), f("b.md")]));
  const back = roundTrip(s);
  assert.deepEqual(back.split?.other.tabs, [f("a.md"), f("b.md")]);
  assert.deepEqual(back.tabs, [f("a.md")]);
  assert.deepEqual(shownGroup(back).split?.other.tabs, [f("a.md"), f("b.md")]);
});

test("a broken or empty second pane opens as one pane, and the share stays in range", () => {
  const base = { tabs: [f("a.md")], active: f("a.md"), scroll: {} };
  assert.equal(readSession({ ...base, split: { side: "middle", ratio: 0.5, other: { tabs: [f("b.md")] } } })!.split, undefined);
  assert.equal(readSession({ ...base, split: { side: "left", ratio: 0.5, other: { tabs: [] } } })!.split, undefined);
  assert.equal(readSession({ ...base, split: { side: "right", ratio: 5, other: { tabs: [f("b.md")] } } })!.split?.ratio, 0.8);
});

test("unknown tabs in the second pane are kept", () => {
  const raw = { tabs: [f("a.md")], active: f("a.md"), scroll: {}, split: { side: "left", ratio: 0.4, other: { tabs: [f("b.md"), { future: 1 }], active: f("b.md"), scroll: {} } } };
  const s = readSession(raw)!;
  assert.deepEqual((writeSession(s) as { split: { other: { tabs: unknown[] } } }).split.other.tabs, [f("b.md"), { future: 1 }]);
  show(s, [f("a.md")], split([f("b.md"), f("c.md")]));
  assert.deepEqual((writeSession(s) as { split: { other: { tabs: unknown[] } } }).split.other.tabs, [f("b.md"), { future: 1 }, f("c.md")]);
});

test("each group keeps its own second pane; a locked one keeps its saved one", () => {
  const s = emptySession();
  show(s, [f("a.md")], split([f("b.md")]));
  const g = addGroup(s, "Work", { tabs: [f("c.md")], active: f("c.md"), pinned: [], preview: null });
  switchGroup(s, g.id);
  assert.equal(second(s), undefined);
  show(s, [f("c.md")], split([f("d.md")], f("d.md")));
  lockGroup(s, g, true);
  assert.equal(second(s)?.other.preview, null);
  show(s, [f("c.md")]);
  assert.equal(second(s), undefined);
  switchGroup(s, "default");
  assert.deepEqual(second(s)?.other.tabs, [f("b.md")]);
  switchGroup(s, g.id);
  assert.deepEqual(second(s)?.other.tabs, [f("d.md")], "a locked group shows its saved panes");
  show(s, [f("c.md")]);
  reopenShown(s);
  assert.deepEqual(second(s)?.other.tabs, [f("d.md")], "reopening a locked group gets its saved panes back");
  show(s, [f("c.md")]);
  saveShownTabs(s);
  assert.equal(g.split, undefined);
});

test("a folder leaving the project closes a second pane left empty", () => {
  const s = emptySession();
  show(s, [f("a.md")], split([f("b.md", "f2")]));
  dropFolder(s, "f2");
  assert.equal(s.split, undefined);
  assert.equal(shownGroup(s).split, undefined);
});

test("a window's second pane is checked and keeps only known files", () => {
  const known = (a: FileAddress): boolean => a.folderId === "f1";
  assert.equal(knownSplit({ side: "left", ratio: 0.5, other: { tabs: [f("x.md", "gone")] } }, known), undefined);
  assert.equal(knownSplit("nonsense", known), undefined);
  const kept = knownSplit({ side: "right", ratio: 0.3, other: { tabs: [f("x.md", "gone"), f("a.md")], active: f("x.md", "gone"), scroll: {} } }, known);
  assert.deepEqual(kept?.other.tabs, [f("a.md")]);
  assert.deepEqual(kept?.other.active, f("a.md"));
});

test("the second pane's views and scrolling together are kept, and dropped when broken", () => {
  const known = (a: FileAddress): boolean => a.folderId === "f1";
  const raw = { side: "left", ratio: 0.5, other: { tabs: [f("a.md")] } };
  const views = { "f1:a.md": "raw" as const };
  const kept = knownSplit({ ...raw, other: { ...raw.other, views: { ...views, "f1:b.md": "odd" } }, together: true }, known);
  assert.deepEqual(kept?.other.views, views);
  assert.equal(kept?.together, true);
  const old = knownSplit({ ...raw, views: { left: "raw", right: "github" }, together: "yes" }, known);
  assert.equal(old?.other.views, undefined, "a session of before, with one view per side, says nothing about its files");
  assert.equal(old?.together, undefined);
  const s = emptySession();
  const shown = split([f("b.md"), f("c.md", "f2")]);
  show(s, [f("a.md")], { ...shown, other: { ...shown.other, views: { "f1:b.md": "raw", "f2:c.md": "github" } }, together: true });
  assert.deepEqual(second(s)?.other.views, { "f1:b.md": "raw", "f2:c.md": "github" });
  assert.deepEqual(roundTrip(s).split?.other.views, { "f1:b.md": "raw", "f2:c.md": "github" }, "after a restart");
  assert.equal(second(s)?.together, true);
  dropFolder(s, "f2");
  assert.deepEqual(second(s)?.other.views, { "f1:b.md": "raw" });
});

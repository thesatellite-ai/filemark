import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AppState } from "../src/main/state";
import {
  addGroup,
  dropFolder,
  emptySession,
  findGroup,
  lockGroup,
  moveGroup,
  readSession,
  recordShown,
  removeGroup,
  renameGroup,
  reopenShown,
  saveShownTabs,
  setTabs,
  shownGroup,
  switchGroup,
  writeSession,
} from "../src/main/tabGroups";
import type { FileAddress, ProjectSession } from "../src/shared/contract";
import { applyTabOp, type Tabs } from "../src/shared/tabOps";

const f = (relPath: string, folderId = "f1"): FileAddress => ({ folderId, relPath });
const names = (tabs: FileAddress[]): string[] => tabs.map((t) => t.relPath);
const show = (s: ProjectSession, tabs: FileAddress[], active = tabs[0] ?? null, scroll: Record<string, number> = {}): boolean =>
  recordShown(s, s.group, { tabs, active, scroll, pinned: [], preview: null });

test("a session file from 0.1.0 opens with all its tabs in Default", () => {
  const old = { tabs: [f("a.md"), f("b.md")], active: f("b.md"), scroll: { "f1:b.md": 120 }, bounds: { x: 1, y: 2, width: 800, height: 600 } };
  const s = readSession(JSON.parse(JSON.stringify(old)))!;
  assert.equal(s.group, "default");
  assert.equal(s.groups.length, 1);
  assert.deepEqual(names(s.groups[0]!.tabs), ["a.md", "b.md"]);
  assert.deepEqual(s.groups[0]!.active, f("b.md"));
  assert.deepEqual(s.groups[0]!.scroll, { "f1:b.md": 120 });
  assert.deepEqual(s.bounds, old.bounds);
  assert.deepEqual(names(s.tabs), ["a.md", "b.md"]);
});

test("unknown fields are kept, broken groups dropped, Default fixed in place", () => {
  const raw = {
    tabs: [],
    active: null,
    scroll: {},
    bounds: null,
    later: { x: 1 },
    group: "gone",
    groups: [{ id: "g1", name: "One", locked: true, tabs: [f("x.md"), 7], active: null, scroll: {}, color: "red" }, { id: 3 }, { id: "default", name: "Renamed", locked: true, tabs: [] }],
  };
  const s = readSession(raw)!;
  assert.deepEqual(s.groups.map((g) => [g.id, g.name, g.locked]), [["default", "Default", false], ["g1", "One", true]]);
  assert.deepEqual(names(s.groups[1]!.tabs), ["x.md"]);
  assert.equal((s.groups[1] as unknown as { color: string }).color, "red");
  assert.deepEqual((s as unknown as { later: unknown }).later, { x: 1 });
  assert.equal(s.group, "default", "a missing shown group falls back to Default");
  assert.equal(readSession({ tabs: "no" }), null);
});

test("tabs only a later version can read are written back in their place", () => {
  const later = { folderId: "f1", path: "new-shape.md" };
  const group = (id: string, tabs: unknown[]) => ({ id, name: id, locked: false, tabs, active: null, scroll: {} });
  const raw = {
    tabs: [later, f("a.md"), f("b.md")],
    active: f("a.md"),
    scroll: {},
    bounds: null,
    group: "default",
    groups: [group("default", [later, f("a.md"), f("b.md")]), group("g1", [f("x.md"), 7, f("y.md"), "z"])],
  };
  const s = readSession(JSON.parse(JSON.stringify(raw)))!;
  assert.deepEqual(names(s.tabs), ["a.md", "b.md"], "the window only gets tabs it can show");
  // The window saves, closes b.md, and switches groups and back.
  show(s, [f("a.md"), f("c.md")]);
  switchGroup(s, "g1");
  show(s, [f("y.md"), f("x.md")]);
  switchGroup(s, "default");
  const written = JSON.parse(JSON.stringify(writeSession(s))) as { tabs: unknown[]; groups: { tabs: unknown[] }[] };
  assert.deepEqual(written.tabs, [later, f("a.md"), f("c.md")]);
  assert.deepEqual(written.groups[0]!.tabs, [later, f("a.md"), f("c.md")]);
  assert.deepEqual(written.groups[1]!.tabs, [f("y.md"), "z", f("x.md"), 7], "each stays after the tab it followed");
  // Read again by this version: nothing is lost on the second round either.
  assert.deepEqual(JSON.parse(JSON.stringify(writeSession(readSession(written)!))), written);
});

test("a session file from 0.1.0 with an unknown tab keeps it in Default", () => {
  const s = readSession({ tabs: [f("a.md"), { url: "later" }], active: null, scroll: {}, bounds: null })!;
  const written = writeSession(s) as { tabs: unknown[]; groups: { tabs: unknown[] }[] };
  assert.deepEqual(written.groups[0]!.tabs, [f("a.md"), { url: "later" }]);
  assert.deepEqual(written.tabs, [f("a.md"), { url: "later" }]);
});

test("an old file on disk is not moved aside as broken", () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-groups-")));
  mkdirSync(join(home, "sessions"));
  writeFileSync(join(home, "sessions", "p1.json"), JSON.stringify({ tabs: [f("a.md")], active: f("a.md"), scroll: {}, bounds: null }));
  const state = new AppState(home);
  const s = state.session("p1").value;
  assert.deepEqual(names(shownGroup(s).tabs), ["a.md"]);
  state.session("p1").saveNow();
  const stored = JSON.parse(readFileSync(join(home, "sessions", "p1.json"), "utf8")) as ProjectSession;
  assert.deepEqual(names(stored.tabs), ["a.md"], "the old fields still say what is shown");
  assert.equal(stored.groups.length, 1);
});

test("groups keep their own tabs; a late save for another group is dropped", () => {
  const s = emptySession();
  show(s, [f("a.md"), f("b.md")]);
  const g = addGroup(s, "Research", { pinned: [], preview: null, tabs: [f("c.md")], active: f("c.md") });
  assert.ok(switchGroup(s, g.id));
  assert.deepEqual(names(s.tabs), ["c.md"]);
  // The window had not seen the switch yet and saved Default's tabs.
  assert.equal(recordShown(s, "default", { pinned: [], preview: null, tabs: [f("a.md"), f("b.md"), f("z.md")], active: null, scroll: {} }), false);
  assert.deepEqual(names(s.tabs), ["c.md"]);
  assert.deepEqual(names(s.groups[0]!.tabs), ["a.md", "b.md"]);
  show(s, [f("c.md"), f("d.md")]);
  assert.deepEqual(names(g.tabs), ["c.md", "d.md"]);
  switchGroup(s, "default");
  assert.deepEqual(names(s.tabs), ["a.md", "b.md"]);
});

test("100 fast switches with saves racing never mix tabs", () => {
  const s = emptySession();
  show(s, [f("a1.md"), f("a2.md")]);
  const b = addGroup(s, "B", { pinned: [], preview: null, tabs: [f("b1.md")], active: f("b1.md") });
  const c = addGroup(s, "C", { pinned: [], preview: null, tabs: [f("c1.md"), f("c2.md"), f("c3.md")], active: f("c3.md") });
  const want = new Map(s.groups.map((g) => [g.id, names(g.tabs)]));
  const order = ["default", b.id, c.id];
  // The window echoes what it was told, one step behind.
  let windowShows: { group: string; tabs: FileAddress[] } = { group: "default", tabs: [...s.tabs] };
  for (let i = 0; i < 100; i++) {
    const next = order[(i * 7 + 1) % 3]!;
    switchGroup(s, next);
    recordShown(s, windowShows.group, { pinned: [], preview: null, tabs: windowShows.tabs, active: windowShows.tabs[0] ?? null, scroll: {} });
    windowShows = { group: s.group, tabs: [...s.tabs] };
  }
  for (const g of s.groups) assert.deepEqual(names(g.id === s.group ? s.tabs : g.tabs), want.get(g.id), g.name);
});

test("a locked group goes back to its saved tabs when opened again", () => {
  const s = emptySession();
  const g = addGroup(s, "Fixed", { pinned: [], preview: null, tabs: [f("a.md")], active: f("a.md") });
  switchGroup(s, g.id);
  lockGroup(s, g, true);
  show(s, [f("a.md"), f("extra.md")], f("extra.md"), { "f1:a.md": 300 });
  assert.deepEqual(names(s.tabs), ["a.md", "extra.md"], "you can still open files");
  assert.deepEqual(names(g.tabs), ["a.md"]);
  assert.equal(g.scroll["f1:a.md"], 300, "where you read still counts");
  // A reload is not opening again: nothing happens to what is shown.
  assert.deepEqual(names(readSession(JSON.parse(JSON.stringify(s)))!.tabs), ["a.md", "extra.md"]);
  // Closing and opening the project:
  reopenShown(s);
  assert.deepEqual(names(s.tabs), ["a.md"]);
  // Switching away and back:
  show(s, [f("a.md"), f("other.md")]);
  switchGroup(s, "default");
  switchGroup(s, g.id);
  assert.deepEqual(names(s.tabs), ["a.md"]);
  // Saving these tabs changes what it keeps.
  show(s, [f("a.md"), f("kept.md")]);
  saveShownTabs(s);
  switchGroup(s, "default");
  switchGroup(s, g.id);
  assert.deepEqual(names(s.tabs), ["a.md", "kept.md"]);
  // Unlocking keeps the present tabs.
  show(s, [f("now.md")]);
  lockGroup(s, g, false);
  assert.deepEqual(names(g.tabs), ["now.md"]);
});

test("names: 1 to 60 characters, unique without regard to capitals", () => {
  const s = emptySession();
  const g = addGroup(s, "  Research ", { pinned: [], preview: null, tabs: [], active: null });
  assert.equal(g.name, "Research");
  assert.throws(() => addGroup(s, "research", { pinned: [], preview: null, tabs: [], active: null }), /already a group called "Research"/);
  assert.throws(() => addGroup(s, "DEFAULT", { pinned: [], preview: null, tabs: [], active: null }), /already/);
  assert.throws(() => addGroup(s, " ", { pinned: [], preview: null, tabs: [], active: null }), /empty/);
  assert.throws(() => addGroup(s, "x".repeat(61), { pinned: [], preview: null, tabs: [], active: null }), /at most 60/);
  addGroup(s, "x".repeat(60), { pinned: [], preview: null, tabs: [], active: null });
  assert.throws(() => addGroup(s, "12", { pinned: [], preview: null, tabs: [], active: null }), /only a number/);
  renameGroup(s, g, "RESEARCH");
  assert.equal(g.name, "RESEARCH", "a group may change its own capitals");
  assert.equal(findGroup(s, "research"), g);
  assert.equal(findGroup(s, "2"), g);
  assert.equal(findGroup(s, g.id), g);
  assert.throws(() => findGroup(s, "nope"), /No group "nope".*\n\s+1\s+Default/s);
  assert.throws(() => findGroup(s, "Reserch"), /No group "Reserch" in this project\. Did you mean "RESEARCH"\? Groups:/);
});

test("Default can't be renamed, deleted, moved or locked", () => {
  const s = emptySession();
  const d = s.groups[0]!;
  assert.throws(() => renameGroup(s, d, "X"), /Default group can't be renamed/);
  assert.throws(() => removeGroup(s, d), /deleted/);
  assert.throws(() => lockGroup(s, d, true), /locked/);
  addGroup(s, "A", { pinned: [], preview: null, tabs: [], active: null });
  assert.throws(() => moveGroup(s, d, 2), /moved/);
});

test("deleting the shown group shows Default; moving keeps Default first", () => {
  const s = emptySession();
  show(s, [f("d.md")]);
  const a = addGroup(s, "A", { pinned: [], preview: null, tabs: [f("a.md")], active: null });
  const b = addGroup(s, "B", { pinned: [], preview: null, tabs: [], active: null });
  moveGroup(s, b, 2);
  assert.deepEqual(s.groups.map((g) => g.name), ["Default", "B", "A"]);
  assert.throws(() => moveGroup(s, a, 1), /2 to 3/);
  switchGroup(s, a.id);
  removeGroup(s, a);
  assert.equal(s.group, "default");
  assert.deepEqual(names(s.tabs), ["d.md"]);
});

test("removing a folder removes its tabs from every group", () => {
  const s = emptySession();
  show(s, [f("a.md", "f1"), f("b.md", "f2")], f("b.md", "f2"), { "f2:b.md": 5 });
  const g = addGroup(s, "G", { pinned: [], preview: null, tabs: [f("c.md", "f2"), f("d.md", "f1")], active: f("c.md", "f2") });
  dropFolder(s, "f2");
  assert.deepEqual(names(s.tabs), ["a.md"]);
  assert.deepEqual(s.active, f("a.md"));
  assert.deepEqual(s.scroll, {});
  assert.deepEqual(names(g.tabs), ["d.md"]);
  assert.deepEqual(g.active, f("d.md"));
});

test("setTabs on a closed window's shown group also updates the group", () => {
  const s = emptySession();
  setTabs(s, s.groups[0]!, { pinned: [], preview: null, tabs: [f("a.md")], active: f("a.md") });
  assert.deepEqual(names(s.groups[0]!.tabs), ["a.md"]);
  assert.deepEqual(names(s.tabs), ["a.md"]);
});

test("tab changes behave like the mouse", () => {
  const tabs = { pinned: [], preview: null, tabs: [f("a"), f("b"), f("c")], active: f("b") };
  assert.deepEqual(applyTabOp(tabs, { kind: "close", file: f("b") }).active, f("c"));
  assert.deepEqual(applyTabOp({ ...tabs, active: f("c") }, { kind: "close", file: f("c") }).active, f("b"));
  assert.deepEqual(applyTabOp(tabs, { kind: "step", step: 1 }).active, f("c"));
  assert.deepEqual(applyTabOp({ ...tabs, active: f("c") }, { kind: "step", step: 1 }).active, f("a"));
  assert.deepEqual(applyTabOp(tabs, { kind: "step", step: -1 }).active, f("a"));
  assert.deepEqual(names(applyTabOp(tabs, { kind: "move", file: f("c"), position: 1 }).tabs), ["c", "a", "b"]);
  assert.deepEqual(names(applyTabOp(tabs, { kind: "close-others", file: null }).tabs), ["b"]);
  assert.deepEqual(applyTabOp(tabs, { kind: "close-all" }), { tabs: [], active: null, pinned: [], preview: null });
  assert.deepEqual(names(applyTabOp(tabs, { kind: "add", file: f("d") }).tabs), ["a", "b", "c", "d"]);
  assert.throws(() => applyTabOp(tabs, { kind: "show", file: f("zz") }), /not open/);
  assert.throws(() => applyTabOp(tabs, { kind: "move", file: f("a"), position: 4 }), /1 to 3/);
  assert.deepEqual(names(tabs.tabs), ["a", "b", "c"], "the input is not changed");
});

test("pinned tabs stay first and survive close others, close all and close to the right", () => {
  const tabs = { tabs: [f("a"), f("b"), f("c"), f("d")], active: f("b"), pinned: [], preview: null };
  const pinned = applyTabOp(tabs, { kind: "pin", file: f("c"), pinned: true });
  assert.deepEqual(names(pinned.tabs), ["c", "a", "b", "d"]);
  assert.deepEqual(names(pinned.pinned), ["c"]);
  assert.deepEqual(names(applyTabOp(pinned, { kind: "close-others", file: f("a") }).tabs), ["c", "a"]);
  assert.deepEqual(names(applyTabOp(pinned, { kind: "close-all" }).tabs), ["c"]);
  assert.deepEqual(names(applyTabOp(pinned, { kind: "close-right", file: f("a") }).tabs), ["c", "a"]);
  assert.deepEqual(names(applyTabOp(pinned, { kind: "move", file: f("d"), position: 1 }).tabs), ["c", "d", "a", "b"], "others stay after the pinned ones");
  const unpinned = applyTabOp(pinned, { kind: "pin", file: f("c"), pinned: false });
  assert.deepEqual(names(unpinned.pinned), []);
  assert.deepEqual(names(unpinned.tabs), ["c", "a", "b", "d"]);
});

test("twenty preview opens leave one tab; keeping it ends the preview", () => {
  let tabs: Tabs = { tabs: [f("a")], active: f("a"), pinned: [], preview: null };
  for (let i = 0; i < 20; i++) tabs = applyTabOp(tabs, { kind: "preview", file: f(`p${i}`) });
  assert.deepEqual(names(tabs.tabs), ["a", "p19"]);
  assert.deepEqual(tabs.preview, f("p19"));
  assert.deepEqual(tabs.active, f("p19"));
  // An open tab is only shown, never turned into the preview.
  const shown = applyTabOp(tabs, { kind: "preview", file: f("a") });
  assert.deepEqual(names(shown.tabs), ["a", "p19"]);
  assert.deepEqual(shown.preview, f("p19"));
  const kept = applyTabOp(tabs, { kind: "keep", file: f("p19") });
  assert.equal(kept.preview, null);
  assert.deepEqual(names(applyTabOp(kept, { kind: "preview", file: f("q") }).tabs), ["a", "p19", "q"]);
});

test("lock, save and a new group from the shown tabs keep the preview tab as a kept tab", () => {
  const s = emptySession();
  const g = addGroup(s, "Fixed", { pinned: [], preview: null, tabs: [f("a.md")], active: f("a.md") });
  switchGroup(s, g.id);
  recordShown(s, g.id, { tabs: [f("a.md"), f("p.md")], active: f("p.md"), pinned: [], preview: f("p.md"), scroll: {} });
  lockGroup(s, g, true);
  assert.deepEqual(names(g.tabs), ["a.md", "p.md"], "no tab the user sees is missing");
  assert.equal(g.preview, null);
  assert.equal(s.preview, null, "the shown preview tab is kept from now on");
  assert.deepEqual(g.active, f("p.md"));
  // A preview opened later in the locked group stays a passing look...
  recordShown(s, g.id, { tabs: [f("a.md"), f("p.md"), f("q.md")], active: f("q.md"), pinned: [f("a.md")], preview: f("q.md"), scroll: {} });
  assert.deepEqual(names(g.tabs), ["a.md", "p.md"]);
  reopenShown(s);
  assert.deepEqual(names(s.tabs), ["a.md", "p.md"]);
  // ...until "Save these tabs", which saves it as a kept tab.
  recordShown(s, g.id, { tabs: [f("a.md"), f("p.md"), f("q.md")], active: f("q.md"), pinned: [f("a.md")], preview: f("q.md"), scroll: {} });
  saveShownTabs(s);
  assert.deepEqual(names(g.tabs), ["a.md", "p.md", "q.md"]);
  assert.deepEqual(names(g.pinned), ["a.md"], "pins are kept");
  assert.equal(g.preview, null);
  // A group made from the shown tabs keeps the preview tab too.
  const made = addGroup(s, "Made", { tabs: [f("x.md"), f("y.md")], active: f("y.md"), pinned: [], preview: f("y.md") });
  assert.deepEqual(names(made.tabs), ["x.md", "y.md"]);
  assert.equal(made.preview, null);
});

test("session files without pins or a preview read as none; broken marks are dropped", () => {
  const old = readSession({ tabs: [f("a.md")], active: f("a.md"), scroll: {}, bounds: null })!;
  assert.deepEqual(old.pinned, []);
  assert.equal(old.preview, null);
  assert.deepEqual(old.groups[0]!.pinned, []);
  const odd = readSession({ tabs: [f("a.md"), f("b.md")], active: null, scroll: {}, bounds: null, pinned: [f("b.md"), f("gone.md"), 3], preview: f("gone.md") })!;
  assert.deepEqual(names(odd.tabs), ["b.md", "a.md"], "pinned tabs come first");
  assert.deepEqual(names(odd.pinned), ["b.md"]);
  assert.equal(odd.preview, null);
  const shown = readSession(JSON.parse(JSON.stringify(writeSession(odd))))!;
  assert.deepEqual(names(shown.pinned), ["b.md"], "pins survive a save");
});

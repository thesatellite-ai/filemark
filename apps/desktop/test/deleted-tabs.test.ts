import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CommandContext } from "../src/main/commands/handlers";
import { stillGone } from "../src/main/deletedTabs";
import { addGroup, dropDeleted, emptySession, lockGroup, setTabs } from "../src/main/tabGroups";
import { fileId, type FileAddress, type Project, type ProjectSession } from "../src/shared/contract";
import { compareAddress } from "../src/shared/pages";

// Tabs of files deleted on disk leave the groups that are not shown; the
// window closes the shown ones (test/renderer/deletedTabs.test.ts).

const f = (relPath: string): FileAddress => ({ folderId: "f1", relPath });
const names = (tabs: FileAddress[]): string[] => tabs.map((t) => t.relPath);
const tabs = (list: FileAddress[]) => ({ tabs: list, active: list[0] ?? null, pinned: [], preview: null });

function session(): ProjectSession {
  const s = emptySession();
  setTabs(s, s.groups[0]!, tabs([f("plan.md"), f("notes.md")]));
  const other = addGroup(s, "Cedar", tabs([f("plan.md"), f("notes.md")]));
  other.pinned = [f("plan.md")];
  other.split = { side: "left", ratio: 0.5, together: false, other: { ...tabs([f("plan.md")]), scroll: { "f1:plan.md": 40 } } } as never;
  const kept = addGroup(s, "Saved", tabs([f("plan.md")]));
  lockGroup(s, kept, true);
  return s;
}

test("a deleted file leaves groups that are not shown, pinned and on the other side too", () => {
  const s = session();
  assert.equal(dropDeleted(s, [f("plan.md")]), true);
  const [shown, cedar, saved] = s.groups;
  assert.deepEqual(names(shown!.tabs), ["plan.md", "notes.md"], "the shown group is the window's to close");
  assert.deepEqual(names(cedar!.tabs), ["notes.md"]);
  assert.deepEqual(cedar!.pinned, []);
  assert.equal(cedar!.split, undefined, "a side left without tabs closes");
  assert.deepEqual(names(saved!.tabs), ["plan.md"], "a locked group keeps its saved tabs");
  assert.equal(dropDeleted(s, [f("plan.md")]), false, "nothing left to change");
});

test("compare tabs that show a deleted file close in groups that are not shown", () => {
  const s = emptySession();
  const both = compareAddress({ left: fileId(f("notes.md")), right: fileId(f("plan.md")) });
  const withDisk = compareAddress({ left: null, right: fileId(f("plan.md")) });
  const unrelated = compareAddress({ left: fileId(f("notes.md")), right: fileId(f("other.md")) });
  addGroup(s, "Cedar", tabs([f("notes.md"), both, withDisk, unrelated]));
  assert.equal(dropDeleted(s, [f("plan.md")]), true);
  assert.deepEqual(s.groups[1]!.tabs, [f("notes.md"), unrelated]);
});

function world(): { c: CommandContext; project: Project; root: string; home: string; done(): void } {
  const base = mkdtempSync(join(tmpdir(), "fm-deleted-"));
  const root = join(base, "garden");
  const home = join(base, "home");
  mkdirSync(join(root, "docs"), { recursive: true });
  mkdirSync(home);
  const project = { id: "p1", name: "Garden", folders: [{ id: "f1", path: root, label: "garden" }], addedAt: 0, lastOpenedAt: null } as unknown as Project;
  const c = { state: { home, settings: { stored: { settings: { sidebar: { closeDeletedTabs: true } } } } } } as unknown as CommandContext;
  return { c, project, root, home, done: () => rmSync(base, { recursive: true, force: true }) };
}

test("only files still gone, in a folder that is there, without unsaved text, count as deleted", async () => {
  const w = world();
  try {
    // Written again after the delete, as many apps save: not gone.
    writeFileSync(join(w.root, "back.md"), "# Back");
    // Unsaved text kept for it: its tab stays.
    mkdirSync(join(w.home, "unsaved"));
    writeFileSync(join(w.home, "unsaved", "p1.json"), JSON.stringify({ "f1:typed.md": { file: { ...f("typed.md"), path: join(w.root, "typed.md") }, text: "mine", version: null, savedAt: 1 } }));
    const gone = await stillGone(w.c, w.project, [f("back.md"), f("typed.md"), f("docs/old.md"), f("docs/a.md")]);
    assert.deepEqual(names(gone), ["docs/old.md", "docs/a.md"]);
  } finally {
    w.done();
  }
});

test("a project folder that can't be reached closes nothing", async () => {
  const w = world();
  try {
    rmSync(w.root, { recursive: true });
    assert.deepEqual(await stillGone(w.c, w.project, [f("plan.md")]), []);
  } finally {
    w.done();
  }
});

test("with the setting off nothing closes", async () => {
  const w = world();
  try {
    (w.c.state.settings.stored.settings.sidebar as { closeDeletedTabs: boolean }).closeDeletedTabs = false;
    assert.deepEqual(await stillGone(w.c, w.project, [f("plan.md")]), []);
  } finally {
    w.done();
  }
});

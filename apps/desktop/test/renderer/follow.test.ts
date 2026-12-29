import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useLibrary, viewOfFile } from "@/app/store";
import { fileId, type FileAddress, type FileChange, type FileEntry, type FolderSnapshot, type ViewMode } from "../../src/shared/contract";
import type { EditResult, EntryKind, EntryPlace } from "../../src/shared/requests/edit";
import { bridge } from "../../src/renderer/src/bridge";
// Before history, which it and the window load in this order.
import "../../src/renderer/src/commands";
import { canReopenTab, rememberClosedTabs, reopenTab } from "../../src/renderer/src/closedTabs";
import { filesEdited } from "../../src/renderer/src/follow";
import { useGroups } from "../../src/renderer/src/groupState";
import { canGo, go, keepHistory } from "../../src/renderer/src/history";
import { applySnapshots, keepSessionSaved, savedScroll } from "../../src/renderer/src/library";
import { useSplit } from "../../src/renderer/src/split";
import { tabsByUse, trackTabUse } from "../../src/renderer/src/TabSwitcher";

// A rename or move made in Filemark reaches the window twice: as
// `files-edited` from the edit, and as the watcher's "removed" and "added".
// Either can come first; the tabs follow at once and never show the file gone.

const f = (relPath: string, folderId = "f1"): FileAddress => ({ folderId, relPath });
const id = (relPath: string, folderId = "f1"): string => fileId(f(relPath, folderId));
const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath.slice(a.relPath.lastIndexOf("/") + 1), size: 10, mtimeMs: 1 });
const snapshot = (paths: string[]): FolderSnapshot => ({
  folder: { id: "f1", path: "/notes/f1", label: "f1", source: { kind: "local" } },
  missing: false,
  files: paths.map((p) => entry(f(p))),
});
const place = (relPath: string, kind: EntryKind = "file"): EntryPlace => ({ ...f(relPath), path: `/notes/f1/${relPath}`, kind });
const moved = (from: string, to: string, kind: EntryKind = "file"): EditResult => ({
  changes: [{ op: "moved", from: place(from, kind), to: place(to, kind) }],
  undo: null,
  redo: null,
});
const watcher = (removed: string[], added: string[]): FileChange[] => [
  ...removed.map((p): FileChange => ({ ...f(p), type: "removed", own: true })),
  ...added.map((p): FileChange => ({ ...f(p), type: "added", own: true })),
];

const BEFORE = ["Doc.md", "dir/A.md", "dir/B.md", "dir/sub/C.md"];
const AFTER = ["Doc.md", "docs/A.md", "docs/B.md", "docs/sub/C.md"];

/** Doc and dir/A open, A shown and pinned, dir/B on the other side, A scrolled and starred. */
function start(): void {
  useLibrary.setState({ openTabs: [], activeFileId: null });
  useSplit.setState({ split: null });
  applySnapshots([snapshot(BEFORE)], { all: true });
  useLibrary.setState((s) => ({
    openTabs: [id("Doc.md")],
    activeFileId: id("Doc.md"),
    files: { ...s.files, [id("dir/A.md")]: { ...s.files[id("dir/A.md")]!, starred: true } },
    recentIds: [id("dir/A.md"), id("Doc.md")],
    fileRevs: {},
    sidebarTreeCollapsed: { dir: false, "dir/sub": true },
  }));
  useGroups.setState({ pinned: [id("dir/A.md")], preview: null });
  useLibrary.setState({ openTabs: [id("dir/A.md"), id("Doc.md")], activeFileId: id("dir/A.md") });
  useSplit.setState({ split: { side: "left", ratio: 0.5, other: { tabs: [f("dir/B.md")], active: f("dir/B.md"), pinned: [], preview: null, scroll: {} } } });
  savedScroll.save(id("dir/A.md"), 120);
}

function expectFollowed(): void {
  const s = useLibrary.getState();
  expect(s.openTabs).toEqual([id("docs/A.md"), id("Doc.md")]);
  expect(s.activeFileId).toBe(id("docs/A.md"));
  expect(s.files[id("docs/A.md")]).toMatchObject({ path: "docs/A.md", name: "A.md", starred: true });
  expect(s.files[id("docs/A.md")]?.missing).toBeUndefined();
  expect(s.files[id("dir/A.md")]).toBeUndefined();
  expect(s.recentIds).toEqual([id("docs/A.md"), id("Doc.md")]);
  expect(s.sidebarTreeCollapsed).toMatchObject({ docs: false, "docs/sub": true });
  expect(useGroups.getState().pinned).toEqual([id("docs/A.md")]);
  expect(useSplit.getState().split?.other.tabs).toEqual([f("docs/B.md")]);
  expect(useSplit.getState().split?.other.active).toEqual(f("docs/B.md"));
  expect(savedScroll.load(id("docs/A.md"))).toBe(120);
  expect(tabsByUse()[0]).toBe(id("docs/A.md"));
}

/** Every state the tabs went through: none may show a tab's file as gone. */
let gone: string[] = [];

beforeAll(() => {
  bridge.saveSession = vi.fn(async () => undefined);
  keepSessionSaved();
  rememberClosedTabs();
  keepHistory();
  trackTabUse();
  useLibrary.subscribe((now) => {
    for (const tab of now.openTabs) if (now.files[tab]?.missing) gone.push(tab);
  });
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  start();
  gone = [];
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a folder renamed in Filemark", () => {
  it("is followed when files-edited comes before the watcher", () => {
    filesEdited(moved("dir", "docs", "folder"));
    expectFollowed();
    applySnapshots([snapshot(AFTER)], { all: false, changes: watcher(["dir/A.md", "dir/B.md", "dir/sub/C.md"], ["docs/A.md", "docs/B.md", "docs/sub/C.md"]) });
    expectFollowed();
    // Same text under another name: nothing is read again.
    expect(useLibrary.getState().fileRevs).toEqual({});
    vi.advanceTimersByTime(5000);
    expectFollowed();
    expect(gone).toEqual([]);
  });

  it("is followed when the watcher comes first", () => {
    applySnapshots([snapshot(AFTER)], { all: false, changes: watcher(["dir/A.md", "dir/B.md", "dir/sub/C.md"], ["docs/A.md", "docs/B.md", "docs/sub/C.md"]) });
    // Held as it was until the edit says where it went.
    expect(useLibrary.getState().files[id("dir/A.md")]?.missing).toBeUndefined();
    expect(useLibrary.getState().activeFileId).toBe(id("dir/A.md"));
    filesEdited(moved("dir", "docs", "folder"));
    expectFollowed();
    expect(useLibrary.getState().fileRevs).toEqual({});
    vi.advanceTimersByTime(5000);
    expectFollowed();
    expect(gone).toEqual([]);
  });
});

describe("a file renamed in Filemark", () => {
  it("keeps its tab, place and history whichever news comes first", () => {
    for (const editedFirst of [true, false]) {
      start();
      gone = [];
      const after = ["Doc.md", "dir/Alpha.md", "dir/B.md", "dir/sub/C.md"];
      if (editedFirst) filesEdited(moved("dir/A.md", "dir/Alpha.md"));
      applySnapshots([snapshot(after)], { all: false, changes: watcher(["dir/A.md"], ["dir/Alpha.md"]) });
      if (!editedFirst) filesEdited(moved("dir/A.md", "dir/Alpha.md"));
      const s = useLibrary.getState();
      expect(s.openTabs).toEqual([id("dir/Alpha.md"), id("Doc.md")]);
      expect(s.activeFileId).toBe(id("dir/Alpha.md"));
      expect(savedScroll.load(id("dir/Alpha.md"))).toBe(120);
      expect(gone).toEqual([]);
    }
  });

  it("is no step in history: Back goes to the file before, Forward comes back to the new name", async () => {
    filesEdited(moved("dir/A.md", "dir/Alpha.md"));
    expect(canGo(-1)).toBe(true);
    expect(canGo(1)).toBe(false);
    await go(-1);
    expect(useLibrary.getState().activeFileId).toBe(id("Doc.md"));
    await go(1);
    expect(useLibrary.getState().activeFileId).toBe(id("dir/Alpha.md"));
  });

  it("reopens a closed tab under the new name", async () => {
    await useLibrary.getState().closeTab(id("Doc.md"));
    filesEdited(moved("Doc.md", "Guide.md"));
    applySnapshots([snapshot(["Guide.md", "dir/A.md", "dir/B.md", "dir/sub/C.md"])], { all: false, changes: watcher(["Doc.md"], ["Guide.md"]) });
    expect(canReopenTab()).toBe(true);
    await reopenTab();
    expect(useLibrary.getState().openTabs).toContain(id("Guide.md"));
  });

  it("follows a change of capitals only", () => {
    filesEdited(moved("dir/A.md", "dir/a.md"));
    applySnapshots([snapshot(["Doc.md", "dir/a.md", "dir/B.md", "dir/sub/C.md"])], { all: false, changes: watcher(["dir/A.md"], ["dir/a.md"]) });
    expect(useLibrary.getState().activeFileId).toBe(id("dir/a.md"));
    expect(gone).toEqual([]);
  });
});

describe("the view of a renamed file", () => {
  const view = (relPath: string) => viewOfFile(useLibrary.getState(), id(relPath));
  const views = (fileViews: Record<string, ViewMode>): void => useLibrary.setState({ fileViews });

  it("goes with it, on both sides", () => {
    start();
    views({ [id("dir/A.md")]: "raw" });
    useSplit.setState((s) => ({ split: { ...s.split!, other: { ...s.split!.other, views: { [id("dir/B.md")]: "github" } } } }));
    filesEdited(moved("dir", "docs", "folder"));
    expect([view("docs/A.md"), view("dir/A.md")]).toEqual(["raw", "rendered"]);
    expect(useSplit.getState().split?.other.views).toEqual({ [id("docs/B.md")]: "github" });
  });

  it("is not the one an older file left under the new name", () => {
    start();
    views({ [id("Old.md")]: "raw" });
    filesEdited(moved("Doc.md", "Old.md"));
    expect(view("Old.md")).toBe("rendered");
  });

  it("is right when one takes the name another one had", () => {
    start();
    views({ [id("Doc.md")]: "raw", [id("dir/A.md")]: "github" });
    filesEdited({ changes: [...moved("Doc.md", "New.md").changes, ...moved("dir/A.md", "Doc.md").changes], undo: null, redo: null });
    expect([view("New.md"), view("Doc.md"), view("dir/A.md")]).toEqual(["raw", "github", "rendered"]);
  });
});

describe("files that are really gone", () => {
  it("show as gone once the wait ends when no edit says where they went", () => {
    applySnapshots([snapshot(["Doc.md", "dir/B.md", "dir/sub/C.md"])], { all: false, changes: watcher(["dir/A.md"], []) });
    expect(useLibrary.getState().files[id("dir/A.md")]?.missing).toBeUndefined();
    vi.advanceTimersByTime(5000);
    expect(useLibrary.getState().files[id("dir/A.md")]?.missing).toBe(true);
  });

  it("show as gone at once after a trash, whichever news comes first", () => {
    const trashed: EditResult = { changes: [{ op: "trashed", from: place("dir/A.md"), trash: "/trash/A.md" }], undo: null, redo: null };
    applySnapshots([snapshot(["Doc.md", "dir/B.md", "dir/sub/C.md"])], { all: false, changes: watcher(["dir/A.md"], []) });
    filesEdited(trashed);
    expect(useLibrary.getState().files[id("dir/A.md")]?.missing).toBe(true);

    start();
    filesEdited(trashed);
    applySnapshots([snapshot(["Doc.md", "dir/B.md", "dir/sub/C.md"])], { all: false, changes: watcher(["dir/A.md"], []) });
    expect(useLibrary.getState().files[id("dir/A.md")]?.missing).toBe(true);
  });

  it("show as gone at once when another program removed them", () => {
    applySnapshots([snapshot(["Doc.md", "dir/B.md", "dir/sub/C.md"])], { all: false, changes: [{ ...f("dir/A.md"), type: "removed" }] });
    expect(useLibrary.getState().files[id("dir/A.md")]?.missing).toBe(true);
  });
});

describe("a single file taken in by a whole folder added later", () => {
  it("keeps its tab, pin, scroll and star, and stays in sight in the sidebar", () => {
    const alone: FolderSnapshot = { ...snapshot([]), folder: { id: "one", path: "/notes/f1/dir/sub", label: "sub", source: { kind: "local" }, only: ["C.md"] }, files: [entry(f("C.md", "one"))] };
    applySnapshots([snapshot(BEFORE), alone], { all: true });
    useLibrary.setState((s) => ({
      openTabs: [id("C.md", "one"), id("Doc.md")],
      activeFileId: id("C.md", "one"),
      files: { ...s.files, [id("C.md", "one")]: { ...s.files[id("C.md", "one")]!, starred: true } },
      sidebarTreeCollapsed: { dir: true, "dir/sub": true },
    }));
    useGroups.setState({ pinned: [id("C.md", "one")], preview: null });
    savedScroll.save(id("C.md", "one"), 77);
    gone = [];
    const to = place("dir/sub/C.md");
    filesEdited({ changes: [{ op: "moved", from: { ...to, folderId: "one", relPath: "C.md" }, to }], undo: null, redo: null });
    applySnapshots([snapshot(BEFORE)], { all: true });
    const s = useLibrary.getState();
    expect(s.openTabs).toEqual([id("dir/sub/C.md"), id("Doc.md")]);
    expect(s.activeFileId).toBe(id("dir/sub/C.md"));
    expect(s.files[id("dir/sub/C.md")]).toMatchObject({ starred: true });
    expect(useGroups.getState().pinned).toEqual([id("dir/sub/C.md")]);
    expect(savedScroll.load(id("dir/sub/C.md"))).toBe(77);
    expect(s.sidebarTreeCollapsed).toMatchObject({ dir: false, "dir/sub": false });
    expect(gone).toEqual([]);
  });
});

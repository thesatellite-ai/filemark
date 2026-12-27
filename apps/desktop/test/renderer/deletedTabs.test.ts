import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress, type FileChange, type FileEntry, type FolderSnapshot } from "../../src/shared/contract";
import { CLOSE_DELETED_AFTER_MS } from "../../src/shared/deletedTabs";
import { compareTabId } from "../../src/shared/pages";
import type { EditResult, EntryPlace } from "../../src/shared/requests/edit";
import { bridge } from "../../src/renderer/src/bridge";
// Before history, which the window loads in this order.
import "../../src/renderer/src/commands";

// A file deleted on disk closes its tabs, after a wait; unsaved text, a file
// written again, an unreachable folder and a rename made in Filemark keep them.

const unsaved = new Set<string>();
vi.mock("../../src/renderer/src/editor/docs", async (load) => ({
  ...(await load<typeof import("../../src/renderer/src/editor/docs")>()),
  isUnsaved: (id: string) => unsaved.has(id),
}));

const { canReopenTab, rememberClosedTabs, reopenTab } = await import("../../src/renderer/src/closedTabs");
const { filesDeleted } = await import("../../src/renderer/src/deletedTabs");
const { filesEdited } = await import("../../src/renderer/src/follow");
const { useGroups } = await import("../../src/renderer/src/groupState");
const { applySnapshots, keepSessionSaved } = await import("../../src/renderer/src/library");
const { useSplit } = await import("../../src/renderer/src/split");
const { useWindow } = await import("../../src/renderer/src/windowState");

const f = (relPath: string): FileAddress => ({ folderId: "f1", relPath });
const id = (relPath: string): string => fileId(f(relPath));
const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath.slice(a.relPath.lastIndexOf("/") + 1), size: 10, mtimeMs: 1 });
const snapshot = (paths: string[], missing = false): FolderSnapshot => ({
  folder: { id: "f1", path: "/notes/f1", label: "f1", source: { kind: "local" } },
  missing,
  files: missing ? [] : paths.map((p) => entry(f(p))),
});
const ALL = ["plan.md", "notes.md", "dir/a.md", "dir/b.md"];
const without = (...gone: string[]): string[] => ALL.filter((p) => !gone.includes(p));
const COMPARE = compareTabId({ left: id("notes.md"), right: id("plan.md") });

/** What main.tsx does with the watcher's news: the folder now, then the changes. */
function watcher(paths: string[], type: FileChange["type"], own = false, missing = false): void {
  const list = paths.map((p): FileChange => ({ ...f(p), type, ...(own && { own }) }));
  applySnapshots([snapshot(without(...pathsGone), missing)], { all: false, changes: list });
  filesDeleted(list);
}
let pathsGone: string[] = [];
const remove = (paths: string[], opts: { own?: boolean; missing?: boolean } = {}): void => {
  pathsGone = [...pathsGone, ...paths];
  watcher(paths, "removed", opts.own, opts.missing);
};
const comeBack = (paths: string[]): void => {
  pathsGone = pathsGone.filter((p) => !paths.includes(p));
  watcher(paths, "added");
};
const wait = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(CLOSE_DELETED_AFTER_MS + 100));
const open = (): string[] => useLibrary.getState().openTabs;

beforeAll(() => {
  bridge.saveSession = vi.fn(async () => undefined);
  keepSessionSaved();
  rememberClosedTabs();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  pathsGone = [];
  unsaved.clear();
  useSettings.setState((s) => ({ settings: { ...s.settings, sidebar: { ...s.settings.sidebar, closeDeletedTabs: true } } }));
  useLibrary.setState({ openTabs: [], activeFileId: null });
  useSplit.setState({ split: null });
  applySnapshots([snapshot(ALL)], { all: true });
  useLibrary.setState({ openTabs: [id("plan.md"), id("notes.md"), id("dir/a.md"), COMPARE], activeFileId: id("plan.md") });
  useGroups.setState({ pinned: [id("plan.md")], preview: null });
  useSplit.setState({ split: { side: "left", ratio: 0.5, other: { tabs: [f("plan.md"), f("dir/b.md")], active: f("plan.md"), pinned: [], preview: null, scroll: {} } } as never });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("a file deleted on disk", () => {
  it("closes its tabs on both sides, pinned and compare tabs too, after the wait", async () => {
    remove(["plan.md"]);
    // Not at once: it may come back.
    expect(open()).toContain(id("plan.md"));
    await wait();
    expect(open()).toEqual([id("notes.md"), id("dir/a.md")]);
    expect(useGroups.getState().pinned).toEqual([]);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("dir/b.md")]);
  });

  it("tabs closed on the other side reopen there once the file is back", async () => {
    useLibrary.setState({ openTabs: [id("notes.md")], activeFileId: id("notes.md") });
    remove(["dir/b.md"]);
    await wait();
    expect(useSplit.getState().split?.other.tabs).toEqual([f("plan.md")]);
    comeBack(["dir/b.md"]);
    expect(await reopenTab()).toBeNull();
    // That side is the active one now, with the tab back at its place.
    expect(useSplit.getState().split?.side).toBe("right");
    expect(open()).toEqual([id("plan.md"), id("dir/b.md")]);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("notes.md")]);
  });

  it("deleted in Filemark (own Trash) closes too", async () => {
    remove(["notes.md"], { own: true });
    filesEdited({ changes: [{ op: "trashed", from: { ...f("notes.md"), path: "/notes/f1/notes.md", kind: "file" } as EntryPlace }], undo: null, redo: null } as EditResult);
    await wait();
    expect(open()).not.toContain(id("notes.md"));
    expect(open()).not.toContain(COMPARE);
  });

  it("written again within the wait keeps its tab (delete and rewrite save, git checkout)", async () => {
    remove(["plan.md"]);
    await vi.advanceTimersByTimeAsync(300);
    comeBack(["plan.md"]);
    await wait();
    expect(open()).toEqual([id("plan.md"), id("notes.md"), id("dir/a.md"), COMPARE]);
    expect(useLibrary.getState().files[id("plan.md")]?.missing).toBeUndefined();
  });

  it("with unsaved text stays, marked deleted", async () => {
    unsaved.add(id("plan.md"));
    remove(["plan.md"]);
    await wait();
    expect(open()).toContain(id("plan.md"));
    expect(useLibrary.getState().files[id("plan.md")]?.missing).toBe(true);
    expect(useSplit.getState().split?.other.tabs).toContainEqual(f("plan.md"));
  });

  it("a folder deleted closes the tabs of every file in it", async () => {
    remove(["dir/a.md", "dir/b.md"]);
    await wait();
    expect(open()).toEqual([id("plan.md"), id("notes.md"), COMPARE]);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("plan.md")]);
  });

  it("a project folder that can't be reached closes nothing", async () => {
    remove(ALL, { missing: true });
    await wait();
    expect(open()).toEqual([id("plan.md"), id("notes.md"), id("dir/a.md"), COMPARE]);
  });

  it("a rename made in Filemark is followed, not closed", async () => {
    remove(["dir/a.md"], { own: true });
    filesEdited({ changes: [{ op: "moved", from: { ...f("dir/a.md"), path: "/notes/f1/dir/a.md", kind: "file" }, to: { ...f("dir/c.md"), path: "/notes/f1/dir/c.md", kind: "file" } }], undo: null, redo: null } as EditResult);
    applySnapshots([snapshot([...without("dir/a.md"), "dir/c.md"])], { all: false, changes: [{ ...f("dir/c.md"), type: "added", own: true }] });
    await wait();
    await wait();
    expect(open()).toContain(id("dir/c.md"));
  });

  it("stays open with the setting off", async () => {
    useSettings.setState((s) => ({ settings: { ...s.settings, sidebar: { ...s.settings.sidebar, closeDeletedTabs: false } } }));
    remove(["plan.md"]);
    await wait();
    expect(open()).toContain(id("plan.md"));
    expect(useLibrary.getState().files[id("plan.md")]?.missing).toBe(true);
  });
});

describe("reopen closed tab", () => {
  it("brings the tab back once the file is back, and says so kindly while it is not", async () => {
    useLibrary.setState({ openTabs: [id("notes.md")], activeFileId: id("notes.md") });
    useSplit.setState({ split: null });
    remove(["notes.md"]);
    await wait();
    expect(open()).toEqual([]);
    expect(canReopenTab()).toBe(true);
    expect(await reopenTab()).toMatch(/notes\.md is not on disk any more/);
    expect(useWindow.getState().notice).toMatch(/can't be reopened/);
    expect(open()).toEqual([]);

    useLibrary.setState({ openTabs: [id("plan.md")], activeFileId: id("plan.md") });
    remove(["plan.md"]);
    await wait();
    comeBack(["plan.md"]);
    expect(await reopenTab()).toBeNull();
    expect(open()).toEqual([id("plan.md")]);
  });
});

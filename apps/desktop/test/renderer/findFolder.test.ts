import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileAddress, FileEntry, FolderSnapshot, Project } from "../../src/shared/contract";
import type { SearchCall } from "../../src/shared/requests/find";
import { bridge } from "../../src/renderer/src/bridge";
import { applySnapshots } from "../../src/renderer/src/library";
import { useWindow } from "../../src/renderer/src/windowState";
import { searchFolderPage } from "../../src/renderer/src/find/findCommands";
import { edit, filesChanged, openFolderSearch, searchResults, searchWholeProject, useSearchPanel } from "../../src/renderer/src/find/panel";

const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath.split("/").pop()!, size: 10, mtimeMs: 1 });
const snapshot = (folderId: string, label: string, paths: string[]): FolderSnapshot => ({
  folder: { id: folderId, path: `/desk/${label}`, label, source: { kind: "local" } },
  missing: false,
  files: paths.map((relPath) => entry({ folderId, relPath })),
});
const project = (id: string): Project => ({ id, name: id, folders: [], addedAt: 1, lastOpenedAt: 1 }) as unknown as Project;
const calls: SearchCall[] = [];

// This test environment has no working localStorage: a small one in memory.
const stored = new Map<string, string>();
Object.defineProperty(window, "localStorage", {
  configurable: true,
  value: {
    getItem: (k: string) => stored.get(k) ?? null,
    setItem: (k: string, v: string) => void stored.set(k, String(v)),
    removeItem: (k: string) => void stored.delete(k),
    clear: () => stored.clear(),
  },
});

beforeEach(() => {
  calls.length = 0;
  bridge.search = vi.fn(async (call: SearchCall) => void calls.push(call));
  window.localStorage.clear();
  applySnapshots([snapshot("f1", "docs", ["plans/a.md", "plans/2026/b.md", "other.md"]), snapshot("f2", "notes", ["plans/c.md"])], { all: true });
  useWindow.setState({ project: project("p1") });
  useSearchPanel.setState({ open: false, query: "draft", scope: "project", folder: null, folderGone: false });
});

describe("Search in folder", () => {
  it("lists every folder at any depth, two folders of the same name apart", () => {
    const choices = searchFolderPage().load() as { id: string; title: string; detail?: string }[];
    expect(choices.map((c) => c.title)).toEqual(["docs", "docs/plans", "docs/plans/2026", "notes", "notes/plans"]);
    expect(new Set(choices.map((c) => c.id)).size).toBe(5);
    expect(choices[2]!.detail).toBe("/desk/docs/plans/2026");
  });

  it("opens the panel on that folder, cursor in the field, the text kept, and searches it", () => {
    const choice = (searchFolderPage().load() as { title: string; run?: () => void }[]).find((c) => c.title === "notes/plans")!;
    choice.run!();
    const s = useSearchPanel.getState();
    expect([s.open, s.wantFocus, s.scope, s.query]).toEqual([true, true, "folder", "draft"]);
    expect(s.folder).toEqual({ folderId: "f2", dir: "plans", name: "notes/plans" });
    const start = calls.find((c) => c.cmd === "start") as Extract<SearchCall, { cmd: "start" }>;
    expect(start.search).toMatchObject({ scope: "folder", folder: { folderId: "f2", dir: "plans" } });
  });

  it("is remembered for each project; the x goes back to the whole project and forgets it", () => {
    openFolderSearch("f1", "plans");
    useWindow.setState({ project: project("p2") });
    expect(useSearchPanel.getState().scope).toBe("project");
    useWindow.setState({ project: project("p1") });
    expect(useSearchPanel.getState().folder).toMatchObject({ folderId: "f1", dir: "plans" });
    searchWholeProject();
    expect([useSearchPanel.getState().scope, useSearchPanel.getState().folder]).toEqual(["project", null]);
    expect(window.localStorage.getItem("fv-search-folder:p1")).toBeNull();
  });

  it("All projects leaves the folder too", () => {
    openFolderSearch("f1", "");
    edit({ scope: "all" });
    expect(useSearchPanel.getState().folder).toBeNull();
    expect(window.localStorage.getItem("fv-search-folder:p1")).toBeNull();
  });

  it("says when the folder is gone instead of showing nothing", async () => {
    openFolderSearch("f1", "plans");
    await Promise.resolve();
    const start = calls.find((c) => c.cmd === "start") as Extract<SearchCall, { cmd: "start" }>;
    searchResults({ id: start.id, files: [], replaced: [], searched: 0, total: 0, done: true, truncated: false, skipped: 0, folderGone: true });
    expect(useSearchPanel.getState().folderGone).toBe(true);
  });

  it("says at once when the folder is deleted on disk, and clears it when the folder comes back", async () => {
    openFolderSearch("f1", "plans");
    await Promise.resolve();
    const main = calls.find((c) => c.cmd === "start") as Extract<SearchCall, { cmd: "start" }>;
    searchResults({ id: main.id, files: [], replaced: [], searched: 1, total: 1, done: true, truncated: false, skipped: 0 });
    // Only removed files: the panel still asks, so main can say the folder is gone.
    filesChanged([{ folderId: "f1", relPath: "plans/a.md", type: "removed" }]);
    const check = calls.at(-1) as Extract<SearchCall, { cmd: "start" }>;
    expect(check.only).toEqual([]);
    searchResults({ id: check.id, files: [], replaced: [], searched: 0, total: 0, done: true, truncated: false, skipped: 0, folderGone: true });
    expect(useSearchPanel.getState().folderGone).toBe(true);
    // Back on disk: the message goes and the folder is searched again in full.
    filesChanged([{ folderId: "f1", relPath: "plans/a.md", type: "added" }]);
    const back = calls.at(-1) as Extract<SearchCall, { cmd: "start" }>;
    searchResults({ id: back.id, files: [], replaced: [], searched: 1, total: 1, done: true, truncated: false, skipped: 0 });
    expect(useSearchPanel.getState().folderGone).toBe(false);
    const again = calls.at(-1) as Extract<SearchCall, { cmd: "start" }>;
    expect([again.cmd, again.only, again.search.folder?.dir]).toEqual(["start", undefined, "plans"]);
  });
});

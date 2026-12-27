import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { allCommands } from "../../src/cli/commands";
import { commandData } from "../../src/cli/help";
import { fileId, type FileAddress, type FileEntry, type FolderSnapshot, type Project } from "../../src/shared/contract";
import type { DiskVersion, EditCall, EntryRef, TextForEdit } from "../../src/shared/requests/edit";
import { compareAddress, compareTabId } from "../../src/shared/pages";
import { bridge } from "../../src/renderer/src/bridge";
// Before history, which the window's requests load in this order.
import "../../src/renderer/src/commands";
import { canCloseTabs, useQuestion } from "../../src/renderer/src/editor/closeGuard";
import { filesEdited } from "../../src/renderer/src/follow";
import { useGroups } from "../../src/renderer/src/groupState";
import { createHost } from "../../src/renderer/src/host";
import { applySnapshots, keepSessionSaved, showTabs, shownTabs } from "../../src/renderer/src/library";
import { pageParts } from "../../src/renderer/src/pages";
import { useSplit } from "../../src/renderer/src/split";
import { useWindow } from "../../src/renderer/src/windowState";

// Compare opens as a tab of its own, like in VS Code: one per pair, kept with
// the session, following renames, and its texts freed only when no tab needs them.

vi.mock("../../src/renderer/src/editor/monaco/load", () => {
  const createModel = (start: string) => {
    let text = start;
    let version = 1;
    let disposed = false;
    const listeners: (() => void)[] = [];
    const change = (next: string) => {
      text = next;
      version++;
      for (const listener of listeners) listener();
    };
    const model = {
      getValue: () => text,
      setValue: change,
      getAlternativeVersionId: () => version,
      getFullModelRange: () => null,
      getLanguageId: () => "markdown",
      setEOL() {},
      pushStackElement() {},
      pushEditOperations: (_: unknown, [{ text: next }]: { text: string }[]) => change(next!),
      onDidChangeContent: (listener: () => void) => (listeners.push(listener), { dispose: () => void listeners.splice(listeners.indexOf(listener), 1) }),
      isDisposed: () => disposed,
      dispose: () => void (disposed = true),
    };
    return model;
  };
  const monaco = { editor: { createModel, setModelLanguage() {}, EndOfLineSequence: { LF: 0 } }, Uri: { from: (u: unknown) => u }, languages: { getLanguages: () => [] } };
  return { loadMonaco: async () => monaco, monacoNow: () => monaco };
});

const { discard, modelOf, isUnsaved, openIds } = await import("../../src/renderer/src/editor/docs");
const { compareDiskChanged, compareFiles, compareWithDisk, comparedIds, focusedCompareFile, loadCompare, setCompareFocus, useCompare } = await import("../../src/renderer/src/editor/compare");
const { editorFilesChanged, editorParts, startEditor } = await import("../../src/renderer/src/editor");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: Project = { id: "p1", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null };
const f = (relPath: string): FileAddress => ({ folderId: "f1", relPath });
const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath.split("/").pop()!, size: 10, mtimeMs: 1 });
const snapshot = (files: FileAddress[]): FolderSnapshot => ({
  folder: { id: "f1", path: "/notes", label: "notes", source: { kind: "local" } },
  missing: false,
  files: files.map(entry),
});
const A = fileId(f("docs/a.md"));
const B = fileId(f("b.md"));
const lib = useLibrary.getState;
const versionOf = (text: string): DiskVersion => ({ hash: `hash of ${text}`, size: text.length, mtimeMs: 1 }) as DiskVersion;

/** The disk, by path in the folder; a missing one is not on disk. */
let disk: Record<string, string>;

const read = (ref: EntryRef): TextForEdit => {
  if (!("relPath" in ref)) throw new Error("A path, not an address");
  const place: FileAddress = ref;
  const text = disk[place.relPath];
  if (text === undefined) throw new Error(`No file at ${place.relPath}`);
  return { file: { ...place, path: `/notes/${place.relPath}` }, text, version: versionOf(text), format: { bom: false, eol: "\n", mixed: false } } as TextForEdit;
};

/** Lets the sweep after a tab closes run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeAll(async () => {
  Object.assign(window.filemarkDesktop, { commandHelp: vi.fn(async () => allCommands.map(commandData)), dataFolder: vi.fn(async () => "/data") });
  setHost(createHost("0.1.2", true));
  keepSessionSaved();
  bridge.storageGet = vi.fn(async () => undefined) as typeof bridge.storageGet;
  bridge.storageSet = vi.fn(async () => undefined) as typeof bridge.storageSet;
  bridge.edit = vi.fn(async (call: EditCall) => {
    if (call.cmd === "read") return read(call.entry);
    if (call.cmd === "unsaved-list") return [];
    if (call.cmd === "unsaved-set" || call.cmd === "unsaved-delete") return null;
    throw new Error(call.cmd);
  }) as typeof bridge.edit;
  await startEditor();
});

beforeEach(async () => {
  disk = { "docs/a.md": "alpha\n", "b.md": "beta\n" };
  bridge.saveSession = vi.fn(async () => undefined);
  bridge.groups = vi.fn(async () => null) as typeof bridge.groups;
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useWindow.setState({ project, overlay: null, notices: [], notice: null });
  useSplit.setState({ split: null, cramped: false });
  useGroups.setState({ groups: [], current: "default", pinned: [], preview: null });
  applySnapshots([snapshot([f("docs/a.md"), f("b.md")])], { all: true });
  useLibrary.setState({ openTabs: [A], activeFileId: A });
  // Text typed in one test is not the next one's.
  for (const id of [A, B]) if (isUnsaved(id)) await discard(id);
  await settle();
});

describe("compare as a tab", () => {
  it("opens one tab per pair, named like VS Code, and the same pair goes back to it", async () => {
    expect(await compareFiles(A, B)).toBe(true);
    const files = compareTabId({ left: A, right: B });
    expect(lib().activeFileId).toBe(files);
    expect(await compareWithDisk(A)).toBe(true);
    const withDisk = compareTabId({ left: null, right: A });
    await compareFiles(A, B);
    expect(lib().openTabs).toEqual([A, files, withDisk]);
    expect(lib().activeFileId).toBe(files);
    expect(pageParts.tabOf(files)).toMatchObject({ name: "a.md ↔ b.md", title: "docs/a.md ↔ b.md" });
    expect(pageParts.tabOf(withDisk)).toMatchObject({ name: "a.md (on disk ↔ yours)" });
    expect(lib().recentIds).not.toContain(files);
    expect(await compareFiles(A, A)).toBe(false);
    expect(useWindow.getState().notice).toMatch(/two different files/);
  });

  it("comes back with the session, and a side that is gone says so in a sentence", async () => {
    const files = compareAddress({ left: A, right: fileId(f("gone.md")) });
    showTabs({ tabs: [f("docs/a.md"), files], active: files, pinned: [files], preview: null }, { remember: false });
    const id = fileId(files);
    expect(lib().openTabs).toContain(id);
    expect(shownTabs().pinned).toEqual([files]);
    applySnapshots([snapshot([f("docs/a.md"), f("b.md")])], { all: true });
    expect(lib().openTabs).toContain(id);
    await loadCompare(id);
    expect(useCompare.getState().views[id]).toEqual({ missing: "gone.md is not in the project any more, or can't be read, so there is nothing to compare." });
  });

  it("keeps the texts while a tab shows them, and frees them after the last one closes", async () => {
    await compareFiles(A, B);
    const id = compareTabId({ left: A, right: B });
    await loadCompare(id);
    useLibrary.setState({ openTabs: [id], activeFileId: id });
    await settle();
    expect(openIds().sort()).toEqual([A, B].sort());
    expect(comparedIds().sort()).toEqual([A, B].sort());
    // On the other side too.
    useSplit.setState({ split: { side: "left", ratio: 0.5, other: { tabs: [compareAddress({ left: A, right: B })], active: compareAddress({ left: A, right: B }), pinned: [], preview: null, scroll: {} } } as never });
    useLibrary.setState({ openTabs: [], activeFileId: null });
    await settle();
    expect(openIds().sort()).toEqual([A, B].sort());
    useSplit.setState({ split: null });
    await settle();
    expect(openIds()).toEqual([]);
    expect(useCompare.getState().views[id]).toBeUndefined();
  });

  it("frees the disk's text it made when its tab closes, and shows the disk's text when it changes", async () => {
    await compareWithDisk(A);
    const id = compareTabId({ left: null, right: A });
    await loadCompare(id);
    const view = useCompare.getState().views[id]!;
    if ("missing" in view) throw new Error(view.missing);
    expect(view.left.model.getValue()).toBe("alpha\n");
    disk["docs/a.md"] = "alpha 2\n";
    await compareDiskChanged(A);
    expect(view.left.model.getValue()).toBe("alpha 2\n");
    delete disk["docs/a.md"];
    await compareDiskChanged(A);
    expect(useCompare.getState().views[id]).toMatchObject({ left: { title: "docs/a.md (not on disk)" } });
    useLibrary.setState({ openTabs: [A], activeFileId: A });
    await settle();
    expect(view.left.model.isDisposed()).toBe(true);
    expect(modelOf(A)?.isDisposed()).toBe(false);
  });

  it("closing a file's tab while a compare tab shows it asks nothing and keeps its text; a save takes the side typed in", async () => {
    await compareFiles(A, B);
    const id = compareTabId({ left: A, right: B });
    await loadCompare(id);
    modelOf(B)!.setValue("beta typed\n");
    await vi.waitFor(() => expect(isUnsaved(B)).toBe(true));
    expect(await canCloseTabs([B])).toBe(true);
    expect(useQuestion.getState().question).toBeNull();
    // Closing the compare tab too loses nothing: the text stays unsaved in the file.
    useLibrary.setState({ openTabs: [A], activeFileId: A });
    await settle();
    expect(isUnsaved(B)).toBe(true);
    expect(modelOf(B)?.getValue()).toBe("beta typed\n");
    // Back on the compare tab, the side typed in last is what a save takes.
    useLibrary.setState({ openTabs: [A, id], activeFileId: id });
    setCompareFocus(id, "left");
    expect(focusedCompareFile()).toBe(A);
    setCompareFocus(id, "right");
    expect(focusedCompareFile()).toBe(B);
  });

  it("follows a rename of a compared file: the tab, and its text", async () => {
    await compareFiles(A, B);
    const old = compareTabId({ left: A, right: B });
    await loadCompare(old);
    const model = modelOf(A);
    const C = fileId(f("docs/c.md"));
    disk = { "docs/c.md": "alpha\n", "b.md": "beta\n" };
    filesEdited({ changes: [{ op: "moved", from: { ...f("docs/a.md"), kind: "file" }, to: { ...f("docs/c.md"), kind: "file" } }] } as never);
    const now = compareTabId({ left: C, right: B });
    expect(lib().openTabs).toContain(now);
    expect(lib().openTabs).not.toContain(old);
    expect(lib().activeFileId).toBe(now);
    expect(modelOf(C)).toBe(model);
    await settle();
    await loadCompare(now);
    expect(useCompare.getState().views[now]).toMatchObject({ left: { title: "docs/c.md" } });
  });

  it("shows the unsaved dot on a compare tab whose file side has unsaved text, and closing it still asks nothing", async () => {
    await compareFiles(A, B);
    const files = compareTabId({ left: A, right: B });
    const disk = compareTabId({ left: null, right: B });
    await compareWithDisk(B);
    await loadCompare(files);
    let seen: ReadonlySet<string> = new Set();
    const Probe = () => {
      seen = editorParts.useUnsaved();
      return null;
    };
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root.render(createElement(Probe)));
    expect(seen.has(files)).toBe(false);
    await act(async () => modelOf(B)!.setValue("beta typed\n"));
    await vi.waitFor(() => expect(seen.has(files) && seen.has(disk) && seen.has(B)).toBe(true));
    expect(seen.has(A)).toBe(false);
    expect(await canCloseTabs([files, disk])).toBe(true);
    expect(useQuestion.getState().question).toBeNull();
    await act(async () => root.unmount());
  });

  it("a side shown as gone comes back by itself when the file is on disk again", async () => {
    const G = fileId(f("gone.md"));
    const id = compareTabId({ left: A, right: G });
    useLibrary.setState({ openTabs: [A, id], activeFileId: id });
    await loadCompare(id);
    expect(useCompare.getState().views[id]).toMatchObject({ missing: expect.stringContaining("gone.md") });
    disk["gone.md"] = "back\n";
    applySnapshots([snapshot([f("docs/a.md"), f("b.md"), f("gone.md")])], { all: true });
    editorFilesChanged([{ ...f("gone.md"), type: "added" }]);
    await vi.waitFor(() => expect(useCompare.getState().views[id]).toMatchObject({ right: { title: "gone.md" } }));
  });
});

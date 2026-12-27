import { act, createElement, Fragment } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getHost, setHost } from "@/app/host";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { Sidebar } from "@/app/shell/Sidebar";
import { useLibrary } from "@/app/store";
import { useTree } from "@/app/shell/tree/treeState";
import type { FileAddress, FileEntry, FolderSnapshot, Project } from "../../src/shared/contract";
import type { EditCall, EditResult } from "../../src/shared/requests/edit";
import { bridge } from "../../src/renderer/src/bridge";
import { createHost } from "../../src/renderer/src/host";
import { applySnapshots } from "../../src/renderer/src/library";
import { useWindow } from "../../src/renderer/src/windowState";
import { menuFor, nameProblem, useFileTree } from "../../src/renderer/src/tree/fileTree";
import { TrashQuestion } from "../../src/renderer/src/tree/TrashQuestion";

// The sidebar's file actions, in the desktop app: menus, keys, names typed in
// the tree, and the question before the Trash. The disk is a stub.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();
Element.prototype.scrollTo ??= vi.fn() as typeof Element.prototype.scrollTo;
Element.prototype.getAnimations ??= () => [];
globalThis.CSS ??= { escape: (text: string) => text.replace(/["\\]/g, "\\$&") } as typeof CSS;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath.split("/").pop()!, size: 10, mtimeMs: 1 });
const snapshot = (paths: string[]): FolderSnapshot => ({
  folder: { id: "f1", path: "/desk/docs", label: "docs", source: { kind: "local" } },
  missing: false,
  files: paths.map((relPath) => entry({ folderId: "f1", relPath })),
});
const project = { id: "p1", name: "Notes", folders: [], addedAt: 1, lastOpenedAt: 1 } as unknown as Project;
const PATHS = ["plans/a.md", "plans/Draft.md", "readme.md"];

const extensionHost = getHost();
let root: Root | undefined;
let calls: EditCall[] = [];
const done: EditResult = { changes: [], undo: "Undo Copy", redo: null };

beforeEach(async () => {
  calls = [];
  bridge.edit = vi.fn(async (call: EditCall) => {
    calls.push(call);
    if (call.cmd === "listing" || call.cmd === "show-all") return [];
    if (call.cmd === "open-with-apps") return [{ name: "TextEdit", path: "/apps/TextEdit.app", isDefault: true }];
    return done;
  }) as typeof bridge.edit;
  bridge.copyText = vi.fn(async () => undefined);
  bridge.saveSession = vi.fn(async () => undefined);
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useWindow.setState({ project });
  applySnapshots([snapshot(PATHS)], { all: true });
  // Every test starts with the folders open, whatever the one before folded.
  useLibrary.setState({ sidebarTreeCollapsed: {}, sidebarSections: { "folder:f1": true } });
  useTree.setState({ selected: new Set(), anchor: null, naming: null, menu: null, dropOn: null });
  useFileTree.setState({ held: null, cut: new Set(), trashAsk: null, undo: null, redo: null, showAll: null });
  setHost(createHost("0.1.2", true));
  const box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root!.render(createElement(Fragment, null, createElement(Sidebar), createElement(TrashQuestion))));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  setHost(extensionHost);
});

const tree = () => document.querySelector<HTMLElement>("[data-file-tree]")!;
const row = (key: string) => document.querySelector<HTMLElement>(`[data-tree-line="${key}"]`)!;
const menuItems = () => [...document.querySelectorAll<HTMLButtonElement>("[data-tree-menu] [data-menu-item]")];
const shown = () => menuItems().map((b) => b.textContent);
const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));

async function rightClick(el: Element) {
  await act(async () => void el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 40, clientY: 60 })));
  await flush();
}
async function press(el: Element, key: string, code: string, mods: KeyboardEventInit = {}) {
  await act(async () => void el.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mods })));
  await flush();
}
async function click(el: Element, mods: MouseEventInit = {}) {
  await act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...mods })));
  await flush();
}

describe("the sidebar's right-click menu", () => {
  it("on a file has the spec's items with their keys; what can't apply is left out or off", async () => {
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    expect(shown()).toEqual([
      "New File…",
      "New Folder…",
      "Open↵",
      "Open to the Side⌃↵",
      "Edit⌘E",
      "Open With",
      "Reveal in Finder⌥⌘R",
      "Open in Terminal",
      "Share…",
      "Select for Compare",
      "Compare with Selected",
      "Cut⌘X",
      "Copy⌘C",
      "Paste⌘V",
      "Duplicate",
      "Copy Path⌥⌘C",
      "Copy Relative Path⌥⇧⌘C",
      "Rename…F2",
      "Delete⌘⌫",
      "Star",
    ]);
    for (const off of ["paste", "compare-with-selected"])
      expect(menuItems().find((b) => b.dataset.menuItem === off)!.getAttribute("aria-disabled")).toBe("true");
  });

  // The closing menu must not take the focus back from what the action opened:
  // the name box closes when it loses the focus, so the action would do nothing.
  // Looked at after a pause, because the menu hands the focus back late.
  const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 300))));
  for (const [id, key] of [
    ["rename", "f1:readme.md"],
    ["rename", "f1/plans"],
    ["new-file", "f1/plans"],
    ["new-folder", "f1/plans"],
  ] as const)
    it(`"${id}" on ${key} leaves the name box open with the focus`, async () => {
      await rightClick(row(key).querySelector("[data-file-id], [data-folder-row]")!);
      await click(menuItems().find((b) => b.dataset.menuItem === id)!);
      await settle();
      expect(document.querySelector("[data-tree-menu]")).toBeNull();
      const box = document.querySelector("[data-name-field] input");
      expect(box).not.toBeNull();
      expect(document.activeElement).toBe(box);
    });

  it("Delete leaves the focus on the question before the Trash", async () => {
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    await click(menuItems().find((b) => b.dataset.menuItem === "trash")!);
    await settle();
    expect(document.querySelector("[data-trash-question]")!.contains(document.activeElement)).toBe(true);
    expect(calls.filter((c) => c.cmd === "trash")).toEqual([]);
  });

  it("a tab can show its file in the sidebar; the sidebar's own menu has no such item", async () => {
    const file = { kind: "file", folderId: "f1", path: "plans/a.md" } as const;
    useLibrary.setState({ activeFileId: "f1:readme.md", sidebarTreeCollapsed: { plans: true }, sidebarSections: { "folder:f1": false } });
    const before = useLibrary.getState().revealRequest;
    const item = menuFor(file, "tab").flat().find((i) => i.label === "Reveal in Explorer View")!;
    await act(async () => item.run!());
    await flush();
    const now = useLibrary.getState();
    expect(now.activeFileId).toBe("f1:plans/a.md");
    expect(now.sidebarSections["folder:f1"]).toBe(true);
    expect(now.sidebarTreeCollapsed.plans).toBe(false);
    expect(now.revealRequest).toBe(before + 1);
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    expect(shown()).not.toContain("Reveal in Explorer View");
  });

  it("Select for Compare says what to do next", async () => {
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    await click(menuItems().find((b) => b.dataset.menuItem === "compare-select")!);
    expect(useWindow.getState().notice).toContain('Compare with "readme.md"');
  });

  it("on a folder has Search in this folder and no Open", async () => {
    await rightClick(row("f1/plans").querySelector("[data-folder-row]")!);
    const items = shown();
    expect(items).toContain("Search in this folder⌥⇧F");
    expect(items).not.toContain("Open↵");
    expect(items).not.toContain("Share…");
  });

  it("on the project folder's header leaves out rename, delete, cut and duplicate", async () => {
    await rightClick(document.querySelector('[data-folder-section="f1"] > div')!);
    const items = shown();
    expect(items).toContain("New File…");
    expect(items.some((t) => t!.startsWith("Rename") || t!.startsWith("Delete") || t === "Duplicate")).toBe(false);
  });

  it("is kept inside by the keys: arrows, a letter, Tab; Escape closes it", async () => {
    tree().focus();
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    const menu = document.querySelector<HTMLElement>("[data-tree-menu]")!;
    menuItems()[0]!.focus();
    await press(menu, "ArrowDown", "ArrowDown");
    expect(document.activeElement?.textContent).toBe("New Folder…");
    await press(menu, "r", "KeyR");
    expect(document.activeElement?.textContent).toBe("Reveal in Finder⌥⌘R");
    await press(menu, "Tab", "Tab");
    expect(document.activeElement?.closest("[data-tree-menu]")).not.toBeNull();
    await press(menu, "Tab", "Tab", { shiftKey: true });
    expect(document.activeElement?.textContent).toBe("Reveal in Finder⌥⌘R");
    await click(document.activeElement!);
    expect(calls.find((c) => c.cmd === "reveal")).toEqual({ cmd: "reveal", entries: [{ folderId: "f1", relPath: "readme.md" }] });
    expect(document.querySelector("[data-tree-menu]")).toBeNull();
  });

  it("opens from the keyboard with ⇧F10 on the row the cursor is on", async () => {
    await click(row("f1:readme.md").querySelector("[data-file-id] button")!);
    await press(tree(), "F10", "F10", { shiftKey: true });
    expect(shown()).toContain("Rename…F2");
    expect(useTree.getState().menu?.on).toEqual([{ kind: "file", folderId: "f1", path: "readme.md" }]);
  });

  it("lists the apps for Open With in its place, by click or by →, and ← goes back", async () => {
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    await click(menuItems().find((b) => b.dataset.menuItem === "open-with")!);
    expect(shown()).toEqual(["TextEdit (default)"]);
    await press(document.activeElement!, "ArrowLeft", "ArrowLeft");
    const openWith = menuItems().find((b) => b.dataset.menuItem === "open-with")!;
    openWith.focus();
    await press(openWith, "ArrowRight", "ArrowRight");
    expect(shown()).toEqual(["TextEdit (default)"]);
  });
});

describe("keys while the tree has the focus", () => {
  it("⌘C then ⌘V on a folder copies into it, never over a file", async () => {
    await click(row("f1:readme.md").querySelector("[data-file-id] button")!);
    await press(tree(), "c", "KeyC", { metaKey: true });
    await click(row("f1/plans").querySelector("[data-folder-row] button")!);
    await press(tree(), "v", "KeyV", { metaKey: true });
    expect(calls.find((c) => c.cmd === "copy")).toEqual({ cmd: "copy", entries: [{ folderId: "f1", relPath: "readme.md" }], to: { folderId: "f1", relPath: "plans" }, keepBoth: true });
  });

  it("⌘-click selects two rows; ⌘⌫ asks once, then both go to the Trash", async () => {
    await click(row("f1:readme.md").querySelector("[data-file-id] button")!);
    await click(row("f1:plans/a.md").querySelector("[data-file-id] button")!, { metaKey: true });
    expect([...useTree.getState().selected].sort()).toEqual(["f1:plans/a.md", "f1:readme.md"]);
    await press(tree(), "Backspace", "Backspace", { metaKey: true });
    expect(document.querySelector("[data-trash-question]")?.textContent).toContain("Move 2 items to the Trash?");
    expect(calls.some((c) => c.cmd === "trash")).toBe(false);
    const yes = [...document.querySelectorAll("button")].find((b) => b.textContent === "Move to Trash")!;
    await click(yes);
    const trash = calls.find((c) => c.cmd === "trash") as Extract<EditCall, { cmd: "trash" }>;
    expect(trash.entries).toHaveLength(2);
    expect(trash.recursive).toBe(true);
  });

  it("\"Don't ask again\" switches the question off in Settings", async () => {
    useSettings.setState({ patch: vi.fn(async () => undefined) } as never);
    await click(row("f1:readme.md").querySelector("[data-file-id] button")!);
    await press(tree(), "Backspace", "Backspace", { metaKey: true });
    await click(document.querySelector("[data-trash-question] input[type=checkbox]")!);
    await click([...document.querySelectorAll("button")].find((b) => b.textContent === "Move to Trash")!);
    expect(useSettings.getState().patch).toHaveBeenCalledWith({ sidebar: { ...DEFAULT_SETTINGS.sidebar, askBeforeTrash: false } });
  });

  it("⌘Z takes back the last change and ⇧⌘Z does it again", async () => {
    useFileTree.setState({ undo: "Undo Rename", redo: "Redo Rename" });
    await click(row("f1:readme.md").querySelector("[data-file-id] button")!);
    await press(tree(), "z", "KeyZ", { metaKey: true });
    expect(calls.some((c) => c.cmd === "undo")).toBe(true);
    useFileTree.setState({ redo: "Redo Rename" });
    await press(tree(), "z", "KeyZ", { metaKey: true, shiftKey: true });
    expect(calls.some((c) => c.cmd === "redo")).toBe(true);
  });
});

describe("names typed in the tree", () => {
  it("F2 selects the name without its ending, checks while typing, and renames", async () => {
    await click(row("f1:plans/a.md").querySelector("[data-file-id] button")!);
    await press(tree(), "F2", "F2");
    const input = document.querySelector<HTMLInputElement>("[data-name-field] input")!;
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["a.md", 0, 1]);
    expect(nameProblem({ kind: "rename", target: { kind: "file", folderId: "f1", path: "plans/a.md" } }, "draft.md")).toContain("in other capitals");
    expect(nameProblem({ kind: "rename", target: { kind: "file", folderId: "f1", path: "plans/a.md" } }, "Draft.md")).toContain("already here");
    expect(nameProblem({ kind: "rename", target: { kind: "file", folderId: "f1", path: "plans/a.md" } }, "A.md")).toBeNull();
    expect(nameProblem({ kind: "rename", target: { kind: "file", folderId: "f1", path: "plans/a.md" } }, "x/y.md")).toContain(`"/"`);
    expect(nameProblem({ kind: "file", at: { folderId: "f1", dir: "" } }, "readme.md/x.md")).toContain("is a file");
    expect(nameProblem({ kind: "file", at: { folderId: "f1", dir: "" } }, "a//b.md")).toContain("needs a name");
    expect(nameProblem({ kind: "folder", at: { folderId: "f1", dir: "" } }, "  ")).toBe("Type a name.");
    await act(async () => useTree.setState({ naming: { ...useTree.getState().naming!, draft: "b.md" } }));
    await press(input, "Enter", "Enter");
    expect(calls.find((c) => c.cmd === "rename")).toEqual({ cmd: "rename", entry: { folderId: "f1", relPath: "plans/a.md" }, name: "b.md" });
  });

  it("keeps a name being typed when the files change on disk", async () => {
    await act(async () => useTree.setState({ naming: { kind: "file", at: { folderId: "f1", dir: "plans" }, draft: "", error: null } }));
    await flush();
    await act(async () => useTree.setState({ naming: { ...useTree.getState().naming!, draft: "new/deep/note.md" } }));
    await act(async () => applySnapshots([snapshot([...PATHS, "later.md"])], { all: true }));
    await flush();
    const input = document.querySelector<HTMLInputElement>("[data-name-field] input")!;
    expect(input.value).toBe("new/deep/note.md");
    await press(input, "Enter", "Enter");
    expect(calls.find((c) => c.cmd === "create")).toEqual({ cmd: "create", parent: { folderId: "f1", relPath: "plans" }, name: "new/deep/note.md", kind: "file" });
  });

  it("New File at the top of the sidebar asks for a name", async () => {
    await click(document.querySelector('[data-tree-toolbar] button[aria-label="New File"]')!);
    // Next to the row the cursor is on (the shown file, which the tree follows).
    expect(useTree.getState().naming).toMatchObject({ kind: "file", at: { folderId: "f1" } });
    expect(document.querySelector("[data-name-field] input")).not.toBeNull();
  });
});

describe("without the host's file actions (the extension)", () => {
  it("has no top bar, no menu of its own and no dragging", async () => {
    await act(async () => root!.unmount());
    const parts = getHost().sidebar!;
    setHost({ ...getHost(), sidebar: { ...parts, files: undefined } });
    root = createRoot(document.body.appendChild(document.createElement("div")));
    await act(async () => root!.render(createElement(Sidebar)));
    expect(document.querySelector("[data-tree-toolbar]")).toBeNull();
    expect(row("f1:readme.md").getAttribute("draggable")).toBeNull();
    await rightClick(row("f1:readme.md").querySelector("[data-file-id]")!);
    expect(document.querySelector("[data-tree-menu]")).toBeNull();
  });
});

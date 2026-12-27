import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { TabStrip } from "@/app/shell/TabStrip";
import { useLibrary } from "@/app/store";
import { allCommands } from "../../src/cli/commands";
import { commandData } from "../../src/cli/help";
import { fileId, type FileAddress, type FileEntry, type FolderSnapshot, type Project } from "../../src/shared/contract";
import { pageAddress, pageTabId } from "../../src/shared/pages";
import { bridge } from "../../src/renderer/src/bridge";
import { canReopenTab, rememberClosedTabs, reopenTab } from "../../src/renderer/src/closedTabs";
import { commandById } from "../../src/renderer/src/commands";
import { groupKey, groupKeysText, groupRowNote, setSystemKeys } from "../../src/renderer/src/groupKeys";
import { moveTabToGroup } from "../../src/renderer/src/groups";
import { useGroups } from "../../src/renderer/src/groupState";
import { HelpPage } from "../../src/renderer/src/HelpPage";
import { createHost } from "../../src/renderer/src/host";
import { go, keepHistory } from "../../src/renderer/src/history";
import { keysOf, listenForKeys } from "../../src/renderer/src/keys";
import { applySnapshots, keepSessionSaved, showTabs, shownTabs } from "../../src/renderer/src/library";
import { pageParts, StartPage } from "../../src/renderer/src/pages";
import { activeSide, focusSide, moveTab, useSplit } from "../../src/renderer/src/split";
import { pinTab } from "../../src/renderer/src/tabActions";
import { tabsByUse, trackTabUse } from "../../src/renderer/src/TabSwitcher";
import { useWindow } from "../../src/renderer/src/windowState";

// Settings, Help and Shortcuts open as tabs that behave like file tabs; ⌃ and
// ⌥⌘ digits show tab groups, and the Mac keeping ⌃1 is said where it matters.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();
globalThis.CSS ??= { escape: (text: string) => text } as typeof CSS;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): [] {
    return [];
  }
} as unknown as typeof IntersectionObserver;

const project: Project = { id: "p1", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null };
const f = (relPath: string): FileAddress => ({ folderId: "f1", relPath });
const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath, size: 10, mtimeMs: 1 });
const snapshot = (files: FileAddress[]): FolderSnapshot => ({
  folder: { id: "f1", path: "/notes", label: "notes", source: { kind: "local" } },
  missing: false,
  files: files.map(entry),
});
const SETTINGS = pageTabId("settings");
const DOC = fileId(f("Doc.md"));
const lib = useLibrary.getState;
const show = useWindow.getState().show;

let root: Root | undefined;
async function draw(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root!.render(element));
  return box;
}
/** Opens a page and waits until its tab is shown and in the tab list. */
async function openPage(request: Parameters<typeof show>[0], id: string): Promise<void> {
  show(request);
  await vi.waitFor(() => {
    expect(lib().activeFileId).toBe(id);
    expect(lib().openTabs).toContain(id);
  });
}
const press = (code: string, init: KeyboardEventInit): KeyboardEvent => {
  const e = new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true, ...init });
  document.body.dispatchEvent(e);
  return e;
};

beforeAll(() => {
  Object.assign(window.filemarkDesktop, { commandHelp: vi.fn(async () => allCommands.map(commandData)), dataFolder: vi.fn(async () => "/data") });
  setHost(createHost("0.1.2", true));
  keepSessionSaved();
  rememberClosedTabs();
  trackTabUse();
  keepHistory();
  listenForKeys();
});

beforeEach(() => {
  bridge.saveSession = vi.fn(async () => undefined);
  bridge.groups = vi.fn(async () => null) as typeof bridge.groups;
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useWindow.setState({ project, overlay: null });
  useSplit.setState({ split: null, cramped: false });
  useGroups.setState({ groups: [], current: "default", pinned: [], preview: null });
  applySnapshots([snapshot([f("Doc.md"), f("Long.md")])], { all: true });
  useLibrary.setState({ openTabs: [DOC], activeFileId: DOC });
  setSystemKeys([]);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("Settings and Help as tabs", () => {
  it("open as tabs, once each, and are never files of the project", async () => {
    await openPage({ kind: "settings" }, SETTINGS);
    await openPage({ kind: "help" }, pageTabId("help"));
    await openPage({ kind: "help", topic: "shortcuts" }, pageTabId("shortcuts"));
    await openPage({ kind: "settings", section: "json" }, SETTINGS);
    expect(lib().openTabs).toEqual([DOC, SETTINGS, pageTabId("help"), pageTabId("shortcuts")]);
    expect(lib().files[SETTINGS]).toBeUndefined();
    expect(lib().recentIds).not.toContain(SETTINGS);
    expect(useWindow.getState().overlay).toBeNull();
  });

  it("are saved with the session, pinned, and kept when the folders change", async () => {
    await openPage({ kind: "settings" }, SETTINGS);
    pinTab(SETTINGS, true);
    expect(shownTabs().tabs).toEqual([pageAddress("settings"), f("Doc.md")]);
    expect(shownTabs().pinned).toEqual([pageAddress("settings")]);
    const saved = vi.mocked(bridge.saveSession).mock.calls.at(-1)![0];
    expect(saved.tabs).toContainEqual(pageAddress("settings"));
    applySnapshots([snapshot([f("Doc.md")])], { all: true });
    expect(lib().openTabs).toEqual([SETTINGS, DOC]);
    expect(lib().activeFileId).toBe(SETTINGS);
  });

  it("keep the settings.jsonc tab, which is in no folder of the project", () => {
    const settingsFile = { folderId: "filemark", relPath: "settings.jsonc" };
    showTabs({ tabs: [f("Doc.md"), settingsFile], active: settingsFile, pinned: [], preview: null }, { remember: false });
    const id = fileId(settingsFile);
    expect(lib().openTabs).toEqual([DOC, id]);
    expect(lib().files[id]).toMatchObject({ name: "settings.jsonc", ext: "jsonc" });
    applySnapshots([snapshot([f("Doc.md")])], { all: true });
    expect(lib().openTabs).toEqual([DOC, id]);
    expect(shownTabs().tabs).toEqual([f("Doc.md"), settingsFile]);
  });

  it("come back from a saved session", () => {
    showTabs({ tabs: [f("Doc.md"), pageAddress("help")], active: pageAddress("help"), pinned: [], preview: null }, { remember: false });
    expect(lib().openTabs).toEqual([DOC, pageTabId("help")]);
    expect(lib().activeFileId).toBe(pageTabId("help"));
  });

  it("close with ⌘W and come back with Reopen closed tab", async () => {
    await openPage({ kind: "settings" }, SETTINGS);
    press("KeyW", { metaKey: true, key: "w" });
    await vi.waitFor(() => expect(lib().openTabs).toEqual([DOC]));
    expect(canReopenTab()).toBe(true);
    await reopenTab();
    expect(lib().openTabs).toContain(SETTINGS);
    expect(lib().activeFileId).toBe(SETTINGS);
  });

  it("are in ⌃Tab's list and in Back and Forward", async () => {
    await openPage({ kind: "settings" }, SETTINGS);
    expect(tabsByUse()[0]).toBe(SETTINGS);
    await lib().setActive(DOC);
    expect(await go(-1)).toBe(true);
    expect(lib().activeFileId).toBe(SETTINGS);
  });

  it("show their name and icon in the tab bar", async () => {
    await openPage({ kind: "settings" }, SETTINGS);
    const box = await draw(createElement(TabStrip));
    const tab = box.querySelector(`[data-tab-id="${SETTINGS}"]`);
    expect(tab?.textContent).toContain("Settings");
    expect(tab?.querySelector("svg")).not.toBeNull();
  });

  it("can sit on the other side, and opening one again goes there", async () => {
    await openPage({ kind: "settings" }, SETTINGS);
    moveTab(SETTINGS, true);
    // It moved, and its side is the active one now; go back to the first side.
    const settingsSide = activeSide();
    expect(lib().openTabs).toContain(SETTINGS);
    focusSide(settingsSide === "left" ? "right" : "left");
    expect(lib().openTabs).not.toContain(SETTINGS);
    await openPage({ kind: "settings" }, SETTINGS);
    expect(activeSide()).toBe(settingsSide);
    expect(useSplit.getState().split?.other.tabs).not.toContainEqual(pageAddress("settings"));
  });

  it("move to another group by their id", async () => {
    moveTabToGroup({ id: SETTINGS, name: "Settings" }, { id: "g2", name: "Review", locked: false, tabs: [], active: null, pinned: [], preview: null, scroll: {} });
    await vi.waitFor(() => expect(bridge.groups).toHaveBeenCalledWith(expect.objectContaining({ cmd: "tab.move", path: SETTINGS, group: "g2" })));
  });

  it("from Help's key list, land in the Settings tab waiting for the new key", async () => {
    const help = await draw(createElement(HelpPage, { topic: "shortcuts" }));
    const row = [...help.querySelectorAll<HTMLButtonElement>("button[title^='Change this key']")].find((b) => /^(Hide|Show) sidebar/.test(b.textContent ?? ""));
    await act(async () => row!.click());
    await vi.waitFor(() => expect(lib().activeFileId).toBe(SETTINGS));
    const View = pageParts.View;
    const page = await draw(createElement(View, { id: SETTINGS, active: true }));
    expect(page.querySelector('[data-shortcut="toggleSidebar"] button')?.textContent).toBe("Press key…");
  });

  it("fill the window without a project, with a way back", async () => {
    useWindow.setState({ project: null });
    useLibrary.setState({ openTabs: [], activeFileId: null });
    const box = await draw(createElement(StartPage, null, createElement("p", { "data-projects": true })));
    await act(async () => show({ kind: "help" }));
    expect(box.querySelector("[data-page=help]")).not.toBeNull();
    expect(lib().openTabs).toEqual([]);
    const back = [...box.querySelectorAll("button")].find((b) => b.textContent === "Projects")!;
    await act(async () => back.click());
    expect(box.querySelector("[data-projects]")).not.toBeNull();
  });
});

describe("keys for tab groups", () => {
  const groups = ["default", "g2", "g3"].map((id) => ({ id, name: id, locked: false, tabs: [], active: null, pinned: [], preview: null, scroll: {} }));

  it("⌃3 and ⌥⌘3 both show group 3; a row turned off does nothing", async () => {
    useGroups.setState({ groups });
    expect(press("Digit3", { ctrlKey: true }).defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(bridge.groups).toHaveBeenLastCalledWith(expect.objectContaining({ cmd: "group.open", group: "g3" })));
    vi.mocked(bridge.groups).mockClear();
    expect(press("Digit3", { metaKey: true, altKey: true, key: "£" }).defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(bridge.groups).toHaveBeenLastCalledWith(expect.objectContaining({ cmd: "group.open", group: "g3" })));
    vi.mocked(bridge.groups).mockClear();
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcuts: { groupKeysAltCmd: false } } });
    expect(press("Digit3", { metaKey: true, altKey: true }).defaultPrevented).toBe(false);
    await new Promise((done) => setTimeout(done, 20));
    expect(bridge.groups).not.toHaveBeenCalled();
  });

  it("show the key that works: ⌥⌘ where the Mac keeps ⌃1", () => {
    expect(keysOf(commandById("go-to-group")!)).toEqual(["⌃1…⌃9"]);
    expect(keysOf(commandById("go-to-group-alt")!)).toEqual(["⌥⌘1…⌥⌘9"]);
    expect(groupKey(1)).toBe("⌃1");
    expect(groupKeysText()).toBe("⌃1…⌃9");
    expect(groupRowNote("groupKeysCtrl")).toBeNull();
    setSystemKeys([
      { code: "Ctrl+Digit1", name: "Switch to Desktop 1" },
      { code: "Ctrl+Digit2", name: "Switch to Desktop 2" },
    ]);
    expect(groupKey(1)).toBe("⌥⌘1");
    expect(groupKey(3)).toBe("⌃3");
    expect(groupKeysText()).toBe("⌥⌘1…⌥⌘9");
    expect(groupRowNote("groupKeysCtrl")).toMatch(/^Your Mac keeps ⌃1, ⌃2 for itself \(Switch to Desktop 1 and more\).*Use ⌥⌘1…⌥⌘9 instead/);
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcuts: { groupKeysAltCmd: false } } });
    expect(groupKey(1)).toBeNull();
  });

  it("Help says why ⌃1 does nothing on this Mac", async () => {
    setSystemKeys([{ code: "Ctrl+Digit1", name: "Switch to Desktop 1" }]);
    const help = await draw(createElement(HelpPage, {}));
    const note = help.querySelector("[data-system-note]");
    expect(note?.textContent).toMatch(/Your Mac keeps ⌃1 for itself \(Switch to Desktop 1\)/);
  });
});

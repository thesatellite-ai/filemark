import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { codesOf } from "@/app/shellCommands";
import { useLibrary } from "@/app/store";
import { MENU_COMMANDS } from "../../src/shared/menuCommands";
import type { Project } from "../../src/shared/contract";
import type { WindowView } from "../../src/shared/requests/content";
import { bridge } from "../../src/renderer/src/bridge";
import { allCommands, commandById, commandsPage, GROUPS, runCommand, titleOf } from "../../src/renderer/src/commands";
import { keysOf, listenForKeys } from "../../src/renderer/src/keys";
import type { ListPage } from "../../src/renderer/src/palette";
import { handlePages, useWindow } from "../../src/renderer/src/windowState";
import { contentRequests } from "../../src/renderer/src/requests/content";

const project: Project = { id: "p1", name: "Field notes", folders: [], addedAt: 0, lastOpenedAt: null };
const repeated = (values: string[]): string[] => values.filter((v, i) => values.indexOf(v) !== i);

/** Modifiers in one order, so "Shift+Mod+X" and "Mod+Shift+X" count as the same. */
const sameOrder = (code: string): string => code.split("+").sort().join("+");

listenForKeys();
const press = (code: string, init: KeyboardEventInit = {}, target: EventTarget = document.body): KeyboardEvent => {
  const event = new KeyboardEvent("keydown", { code, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  vi.clearAllMocks();
  useWindow.setState({ project, overlay: null });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useLibrary.setState({ files: {}, folders: {}, openTabs: [], activeFileId: null, fullscreen: false });
});

describe("the list of commands", () => {
  it("has no id twice", () => {
    expect(repeated(allCommands().map((c) => c.id))).toEqual([]);
  });

  it("gives each key to one command", () => {
    const keys = allCommands().flatMap((c) => codesOf(c, DEFAULT_SETTINGS)).map(sameOrder);
    expect(keys.length).toBeGreaterThan(20);
    expect(repeated(keys)).toEqual([]);
  });

  it("gives every command a title, a known group and something to do", () => {
    for (const command of allCommands()) {
      expect(titleOf(command), command.id).toBeTruthy();
      expect(GROUPS, command.id).toContain(command.group);
      expect(command.run ?? command.page, command.id).toBeTypeOf("function");
    }
  });

  it("has every command of the Mac menu", () => {
    for (const { id } of Object.values(MENU_COMMANDS)) expect(commandById(id)?.id).toBe(id);
  });
});

describe("a project without folders or files", () => {
  it("offers to add a folder, and nothing that needs a file", async () => {
    const ids = (await commandsPage.load()).map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["add-folder", "new-project", "sidebar"]));
    for (const id of ["search", "go-to-file", "rescan", "remove-folder", "copy-path", "star", "close-tab", "revision-mode"]) {
      expect(ids).not.toContain(id);
    }
  });

  it("does not run a command that is not available", () => {
    expect(runCommand(commandById("copy-path")!)).toBe(false);
  });
});

it("the start window has no project commands", async () => {
  useWindow.setState({ project: null });
  const ids = (await commandsPage.load()).map((c) => c.id);
  expect(ids).toContain("switch-project");
  expect(ids).not.toContain("add-folder");
  expect(ids).not.toContain("sidebar");
});

describe("keys", () => {
  it("run their command", () => {
    const openPage = vi.fn();
    handlePages(openPage);
    expect(press("Slash", { metaKey: true }).defaultPrevented).toBe(true);
    expect(openPage).toHaveBeenCalledWith({ kind: "help" });
  });

  it("without ⌘ do nothing while the user types", () => {
    const input = document.body.appendChild(document.createElement("input"));
    press("KeyF", {}, input);
    expect(useLibrary.getState().fullscreen).toBe(false);
    press("KeyF");
    expect(useLibrary.getState().fullscreen).toBe(true);
  });

  it("⌘W closes the dialog first, then the tab, then the window", () => {
    const closeTab = vi.fn();
    useLibrary.setState({ activeFileId: "f1", openTabs: ["f1"], closeTab });
    useWindow.setState({ overlay: { kind: "palette" } });
    press("KeyW", { metaKey: true });
    expect(useWindow.getState().overlay).toBeNull();
    expect(closeTab).not.toHaveBeenCalled();
    press("KeyW", { metaKey: true });
    expect(closeTab).toHaveBeenCalledWith("f1");
    expect(bridge.windowAction).not.toHaveBeenCalled();
    useLibrary.setState({ activeFileId: null, openTabs: [] });
    press("KeyW", { metaKey: true });
    expect(bridge.windowAction).toHaveBeenCalledWith("close");
  });

  it("a key the user chose wins over a fixed one, and the list shows it", () => {
    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleSidebar: "Mod+KeyN" } },
    });
    const before = useLibrary.getState().sidebarOpen;
    press("KeyN", { metaKey: true });
    expect(useLibrary.getState().sidebarOpen).toBe(!before);
    expect(useWindow.getState().overlay).toBeNull();
    expect(keysOf(commandById("sidebar")!)).toHaveLength(1);
    expect(keysOf(commandById("new-project")!)).toEqual([]);
  });
});

describe("keys for files and projects", () => {
  const withFiles = (): void => {
    const file = (id: string, path: string) => ({ id, name: path, ext: "md", path, folderId: "f1", size: 1 });
    useLibrary.setState({ files: { a: file("a", "plan.md"), b: file("b", "notes.md") }, folders: { f1: { id: "f1", name: "docs", handleId: "f1", addedAt: 0 } }, openTabs: ["a"], activeFileId: "a", recentIds: [] });
  };
  const shownPage = (): ListPage => {
    const overlay = useWindow.getState().overlay;
    if (overlay?.kind !== "palette" || !overlay.page || "prompt" in overlay.page) throw new Error("no list is shown");
    return overlay.page;
  };

  it("⌘P goes to a file, ⌃R switches projects, and plain R is still its own key", () => {
    withFiles();
    press("KeyP", { metaKey: true });
    expect(shownPage().placeholder).toBe("Go to file…");
    useWindow.setState({ overlay: null });
    press("KeyR", { ctrlKey: true });
    expect(shownPage().placeholder).toBe("Switch to project…");
    // Without the keyboard's own labels a key shows as its code.
    expect(keysOf(commandById("switch-project")!)).toEqual(["⌃KeyR"]);
    expect(keysOf(commandById("go-to-file")!)).toEqual(["⌘KeyP"]);
  });

  it("⌃R is no other command's key, fixed or from the settings", () => {
    const ctrlR = allCommands().filter((c) => codesOf(c, DEFAULT_SETTINGS).some((code) => sameOrder(code) === sameOrder("Ctrl+KeyR")));
    expect(ctrlR.map((c) => c.id)).toEqual(["switch-project"]);
  });

  it("Go to file takes :line, name:line, @heading and >command", async () => {
    withFiles();
    const page = commandById("go-to-file")!.page!() as ListPage;
    expect(page.route?.("plan")).toBeUndefined();
    expect(page.route?.(">reload")?.query).toBe("reload");
    expect(page.route?.(">x")?.page).toBe(commandsPage);
    expect(page.route?.("@build")?.page.placeholder).toBe("Go to heading…");
    const line = page.route?.(":120")!;
    const openLocation = vi.fn(async () => undefined);
    useLibrary.setState({ openLocation });
    const [goToLine] = await line.page.load();
    await goToLine!.run!();
    expect(openLocation).toHaveBeenCalledWith("a", { line: 120 });
    const named = page.route?.("notes:7")!;
    expect(named.query).toBe("notes");
    const rows = await named.page.load();
    await rows.find((r) => r.id === "b")!.run!();
    expect(openLocation).toHaveBeenCalledWith("b", { line: 7 });
  });
});

describe("the sidebar in reading mode", () => {
  beforeEach(() => useLibrary.setState({ sidebarOpen: true, readingMode: true }));

  it("⌘J and the top bar button leave reading mode and show it", () => {
    expect(titleOf(commandById("sidebar")!)).toBe("Show sidebar");
    runCommand(commandById("sidebar")!);
    expect(useLibrary.getState()).toMatchObject({ readingMode: false, sidebarOpen: true });
    expect(titleOf(commandById("sidebar")!)).toBe("Hide sidebar");
    runCommand(commandById("sidebar")!);
    expect(useLibrary.getState()).toMatchObject({ readingMode: false, sidebarOpen: false });
  });

  it("the command line agrees with the window", async () => {
    const shown = async (): Promise<boolean> => ((await contentRequests["view.show"]({ ask: "view.show" } as never)) as WindowView).sidebar;
    expect(await shown()).toBe(false);
    await contentRequests["view.set"]({ ask: "view.set", name: "sidebar", value: "on" } as never);
    expect(useLibrary.getState()).toMatchObject({ readingMode: false, sidebarOpen: true });
    expect(await shown()).toBe(true);
  });
});

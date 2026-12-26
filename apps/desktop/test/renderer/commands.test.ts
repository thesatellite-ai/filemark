import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { codesOf } from "@/app/shellCommands";
import { useLibrary } from "@/app/store";
import { MENU_COMMANDS } from "../../src/shared/menuCommands";
import type { Project } from "../../src/shared/contract";
import { bridge } from "../../src/renderer/src/bridge";
import { allCommands, commandById, commandsPage, GROUPS, runCommand, titleOf } from "../../src/renderer/src/commands";
import { keysOf, listenForKeys } from "../../src/renderer/src/keys";
import { useWindow } from "../../src/renderer/src/windowState";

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
    expect(press("Slash", { metaKey: true }).defaultPrevented).toBe(true);
    expect(useWindow.getState().overlay).toEqual({ kind: "help" });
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
    useWindow.setState({ overlay: { kind: "help" } });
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

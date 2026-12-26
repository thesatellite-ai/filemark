import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getKeyboardLabels } from "@/app/keyboardLabels";
import { DEFAULT_SETTINGS, matchShortcut, shortcutCodeOf, useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { OptionsPanel } from "@/options/OptionsApp";
import { commandById } from "../../src/renderer/src/commands";
import { keysOf, listenForKeys, loadKeyLabels } from "../../src/renderer/src/keys";
import { useWindow } from "../../src/renderer/src/windowState";

// ⌥ Option is part of a key a person picks in Settings: ⌥⌘J is kept as ⌥⌘J,
// runs only on ⌥⌘J, and shows as ⌥⌘J. Keys saved before keep working.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const key = (code: string, init: Partial<KeyboardEvent> = {}): KeyboardEvent => new KeyboardEvent("keydown", { code, ...init });
const withBinding = (code: string): void =>
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleSidebar: code } } });

listenForKeys();
Element.prototype.scrollIntoView = vi.fn();
let root: Root | undefined;

beforeEach(() => {
  useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null }, overlay: null });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("a key with ⌥ Option", () => {
  it("is stored with Option, modifiers always in one order", () => {
    expect(shortcutCodeOf(key("KeyJ", { metaKey: true, altKey: true }))).toBe("Mod+Alt+KeyJ");
    expect(shortcutCodeOf(key("KeyJ", { metaKey: true, altKey: true, shiftKey: true }))).toBe("Mod+Alt+Shift+KeyJ");
    // As before when Option is not held.
    expect(shortcutCodeOf(key("KeyK", { metaKey: true, shiftKey: true }))).toBe("Mod+Shift+KeyK");
    expect(shortcutCodeOf(key("BracketRight"))).toBe("BracketRight");
  });

  it("matches only with Option, and a key without Option only without it", () => {
    expect(matchShortcut(key("KeyJ", { metaKey: true, altKey: true }), "Mod+Alt+KeyJ")).toBe(true);
    expect(matchShortcut(key("KeyJ", { metaKey: true }), "Mod+Alt+KeyJ")).toBe(false);
    expect(matchShortcut(key("KeyJ", { metaKey: true }), "Mod+KeyJ")).toBe(true);
    expect(matchShortcut(key("KeyJ", { metaKey: true, altKey: true }), "Mod+KeyJ")).toBe(false);
    // Saved keys from before: unchanged.
    expect(matchShortcut(key("KeyK", { metaKey: true, shiftKey: true }), "Mod+Shift+KeyK")).toBe(true);
    expect(matchShortcut(key("KeyF", { shiftKey: true }), "Shift+KeyF")).toBe(true);
    expect(matchShortcut(key("BracketRight"), "BracketRight")).toBe(true);
    expect(matchShortcut(key("BracketRight", { altKey: true }), "BracketRight")).toBe(false);
    // By key position, whatever letter Option would type there.
    expect(matchShortcut(key("KeyJ", { metaKey: true, altKey: true, key: "∆" } as Partial<KeyboardEvent>), "Mod+Alt+KeyJ")).toBe(true);
  });

  it("shows with Option in Settings and in the window's lists", async () => {
    const { prettyChord } = await getKeyboardLabels();
    expect(prettyChord("Mod+Alt+KeyJ")).toMatch(/(⌥|Alt) J$/);
    expect(prettyChord("Mod+Shift+KeyK")).toMatch(/⇧ K$/);
    await loadKeyLabels();
    withBinding("Mod+Alt+KeyJ");
    expect(keysOf(commandById("sidebar")!)).toEqual(["⌥⌘J"]);
  });

  it("runs its command in the window only with Option", () => {
    withBinding("Mod+Alt+KeyJ");
    const before = useLibrary.getState().sidebarOpen;
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, bubbles: true, cancelable: true }));
    expect(useLibrary.getState().sidebarOpen).toBe(before);
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, altKey: true, bubbles: true, cancelable: true }));
    expect(useLibrary.getState().sidebarOpen).toBe(!before);
  });

  it("is caught by the Settings key catcher, and a second key with it is warned about", async () => {
    const setShortcutBinding = vi.fn(async () => undefined);
    useSettings.setState({ setShortcutBinding });
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(createElement(OptionsPanel, { initial: "shortcuts", capture: "toggleSidebar" })));
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ", metaKey: true, altKey: true, bubbles: true, cancelable: true })));
    expect(setShortcutBinding).toHaveBeenCalledWith("toggleSidebar", "Mod+Alt+KeyJ");

    useSettings.setState({
      settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleSidebar: "Mod+Alt+KeyJ", toggleToc: "Mod+Alt+KeyJ" } },
    });
    await act(async () => undefined);
    expect(host.querySelector('[data-shortcut="toggleSidebar"]')!.textContent).toContain("Conflicts with: toggleToc");
  });
});

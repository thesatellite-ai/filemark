import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getHost, setHost } from "@/app/host";
import { ALL_SHORTCUTS, DEFAULT_SETTINGS, getShortcutCode, useSettings } from "@/app/settings";
import { OptionsPanel } from "@/options/OptionsApp";
import { createHost } from "../../src/renderer/src/host";
import { MENU_COMMANDS, menuItemOnKey } from "../../src/shared/menuCommands";
import { useWindow } from "../../src/renderer/src/windowState";
import { listenForKeys } from "../../src/renderer/src/keys";
import { useLibrary } from "@/app/store";

// A key picked in Settings that a Mac menu item already has gets a warning
// naming that item, in the desktop app only.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();
const extensionHost = getHost();
let root: Root | undefined;

async function sidebarRow(code: string): Promise<string> {
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleSidebar: code } } });
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(createElement(OptionsPanel, { initial: "shortcuts" })));
  return host.querySelector('[data-shortcut="toggleSidebar"]')!.textContent ?? "";
}

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  setHost(extensionHost);
  useSettings.setState({ settings: DEFAULT_SETTINGS });
});

describe("a picked key that a menu item has", () => {
  it("is found in the menu's own list, in any modifier order", () => {
    expect(menuItemOnKey("Mod+Alt+KeyI")).toBe(MENU_COMMANDS.devTools);
    expect(menuItemOnKey("Shift+Mod+KeyW")).toBe(MENU_COMMANDS.closeWindow);
    expect(menuItemOnKey("Mod+Shift+Equal")).toBe(MENU_COMMANDS.zoomIn);
    expect(menuItemOnKey("Mod+KeyJ")).toBeUndefined();
  });

  it("no default shortcut has a menu key", () => {
    const clashing = ALL_SHORTCUTS.filter((s) => {
      const code = getShortcutCode(DEFAULT_SETTINGS, s.id);
      return code && menuItemOnKey(code);
    }).map((s) => s.id);
    expect(clashing).toEqual([]);
  });

  it("is warned about in the desktop app's Settings, naming the menu item", async () => {
    useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null } });
    setHost(createHost("0.1.1", true));
    expect(await sidebarRow("Mod+Alt+KeyI")).toContain('Same key as the menu item "Toggle developer tools". The window runs this shortcut instead, when it can; otherwise the menu item runs.');
  });

  it("is not warned about in the extension", async () => {
    expect(await sidebarRow("Mod+Alt+KeyI")).not.toContain("menu item");
  });

  it("runs the shortcut in the window and stops the key, so the menu item does not run", () => {
    listenForKeys();
    useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null }, overlay: null });
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleSidebar: "Mod+Alt+KeyI" } } });
    const before = useLibrary.getState().sidebarOpen;
    const event = new KeyboardEvent("keydown", { code: "KeyI", metaKey: true, altKey: true, bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    expect(useLibrary.getState().sidebarOpen).toBe(!before);
    // Electron gives the menu only the keys the page did not stop.
    expect(event.defaultPrevented).toBe(true);
  });
});

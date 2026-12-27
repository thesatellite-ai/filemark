import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { OptionsPanel } from "@/options/OptionsApp";
import { allCommands } from "../../src/cli/commands";
import { commandData } from "../../src/cli/help";
import { HelpPage } from "../../src/renderer/src/HelpPage";
import { handlePages, useWindow } from "../../src/renderer/src/windowState";

// A click on a key in Help opens Settings on that key, waiting for the new one;
// Esc ends the wait and changes nothing.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Object.assign(window.filemarkDesktop, {
  commandHelp: vi.fn(async () => allCommands.map(commandData)),
  dataFolder: vi.fn(async () => "/data"),
});
globalThis.IntersectionObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): [] {
    return [];
  }
} as unknown as typeof IntersectionObserver;

const scrolled = vi.fn();
let root: Root | undefined;

async function draw(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(element));
  return host;
}

const press = (init: KeyboardEventInit): Promise<void> =>
  act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })));

beforeAll(() => {
  Element.prototype.scrollIntoView = scrolled;
  useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null } });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  useSettings.setState({ settings: DEFAULT_SETTINGS });
});

describe("changing a key from Help", () => {
  it("opens Settings on the clicked key", async () => {
    const openPage = vi.fn();
    handlePages(openPage);
    const host = await draw(createElement(HelpPage, { topic: "shortcuts" }));
    const row = [...host.querySelectorAll<HTMLButtonElement>("button[title^='Change this key']")].find((b) => /^(Hide|Show) sidebar/.test(b.textContent ?? ""));
    expect(row, "a sidebar key in Help").toBeDefined();
    await act(async () => row!.click());
    expect(openPage).toHaveBeenCalledWith({ kind: "settings", section: "shortcuts", shortcut: "toggleSidebar" });
  });

  it("shows that key scrolled into view and waiting, and Esc keeps the old key", async () => {
    const setShortcutBinding = vi.fn(async () => undefined);
    useSettings.setState({ setShortcutBinding });
    const host = await draw(createElement(OptionsPanel, { initial: "shortcuts", capture: "toggleSidebar" }));
    const key = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('[data-shortcut="toggleSidebar"] button')!;
    expect(key().textContent).toBe("Press key…");
    expect(scrolled).toHaveBeenCalled();

    // Esc ends the wait inside Settings: nothing outside sees it, nothing changes.
    const outside = vi.fn();
    document.addEventListener("keydown", outside);
    await press({ key: "Escape", code: "Escape" });
    document.removeEventListener("keydown", outside);
    expect(outside).not.toHaveBeenCalled();
    expect(key().textContent).not.toBe("Press key…");
    expect(setShortcutBinding).not.toHaveBeenCalled();
  });

  it("takes the next key pressed as the new one", async () => {
    const setShortcutBinding = vi.fn(async () => undefined);
    useSettings.setState({ setShortcutBinding });
    await draw(createElement(OptionsPanel, { initial: "shortcuts", capture: "toggleSidebar" }));
    await press({ key: "y", code: "KeyY", metaKey: true });
    expect(setShortcutBinding).toHaveBeenCalledWith("toggleSidebar", "Mod+KeyY");
  });
});

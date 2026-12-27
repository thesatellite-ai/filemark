import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getHost, setHost } from "@/app/host";
import { ALL_SHORTCUTS, DEFAULT_SETTINGS, getShortcutCode, useSettings } from "@/app/settings";
import { OptionsPanel } from "@/options/OptionsApp";
import { createHost } from "../../src/renderer/src/host";
import { FEATURES } from "../../src/shared/features";
import { fixedKeysOn, shortcutList } from "../../src/shared/features/keys";
import { shortcutRows } from "../../src/renderer/src/helpSearch";
import { MENU_COMMANDS, ROLE_MENU_ITEMS } from "../../src/shared/menuCommands";
import { useWindow } from "../../src/renderer/src/windowState";
import { commandById } from "../../src/renderer/src/commands";
import { keysOf } from "../../src/renderer/src/keys";

// A picked key is checked against every key of the app, from the list Help
// shows: the fixed palette keys, the menu's, and keys of one place.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();
const extensionHost = getHost();
let root: Root | undefined;

async function rawRow(code: string): Promise<string> {
  useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleRaw: code } } });
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(createElement(OptionsPanel, { initial: "shortcuts" })));
  return host.querySelector('[data-shortcut="toggleRaw"]')!.textContent ?? "";
}

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
  setHost(extensionHost);
  useSettings.setState({ settings: DEFAULT_SETTINGS });
});

describe("a picked key that a fixed key already has", () => {
  it("finds the keys of one place, and says where they work", () => {
    expect(fixedKeysOn("Mod+Alt+KeyR")).toEqual([
      { title: "Change files in the sidebar: reveal in Finder", command: null, place: "Change files in the sidebar", menu: false },
      { title: "Find in page: regular expression", command: null, place: "Find in page", menu: false },
      { title: "Search panel: regular expression", command: null, place: "Search panel", menu: false },
    ]);
  });

  it("finds fixed palette keys and menu keys", () => {
    expect(fixedKeysOn("Mod+KeyT")).toEqual([{ title: "Show tasks", command: "tasks", place: null, menu: false }]);
    expect(fixedKeysOn("Mod+Shift+KeyW")).toEqual([{ title: "Close window", command: "close-window", place: null, menu: true }]);
    expect(fixedKeysOn("Mod+Alt+KeyI")).toEqual([{ title: "Toggle developer tools", command: "dev-tools", place: null, menu: true }]);
    // A menu item's second key is not in the palette's list, but is found.
    expect(fixedKeysOn("Mod+Shift+Equal").some((u) => u.menu && u.command === "zoom-in")).toBe(true);
    expect(fixedKeysOn("Mod+Alt+KeyJ")).toEqual([]);
  });

  it("finds every menu key and every key of one place", () => {
    for (const item of [...Object.values(MENU_COMMANDS), ...ROLE_MENU_ITEMS]) {
      for (const code of item.codes) expect(fixedKeysOn(code).some((u) => u.menu && u.command === item.id), `${item.id} ${code}`).toBe(true);
    }
    for (const f of FEATURES) {
      for (const k of (f.keys ?? []).filter((k) => !k.menu)) {
        for (const code of k.keys.split(" or ")) {
          if (code.includes(" then ")) continue;
          expect(fixedKeysOn(code).some((u) => u.place === f.title), `${f.id} ${code}`).toBe(true);
        }
      }
    }
  });

  it("does not count a shortcut that Settings can change as fixed", () => {
    for (const s of ALL_SHORTCUTS) {
      const code = getShortcutCode(DEFAULT_SETTINGS, s.id);
      if (code) expect(fixedKeysOn(code).map((u) => u.command), s.id).not.toContain(shortcutList(DEFAULT_SETTINGS).find((r) => r.setting?.endsWith(s.id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)))?.command);
    }
  });

  it("marks which keys can be changed, with the setting that changes them", () => {
    const rows = shortcutList(DEFAULT_SETTINGS);
    const raw = rows.find((r) => r.command === "raw")!;
    expect(raw).toMatchObject({ setting: "shortcuts.toggle-raw", changeable: true, place: null });
    expect(rows.find((r) => r.command === "reopen-tab")).toMatchObject({ setting: null, changeable: false });
    expect(rows.find((r) => r.title === "Find in page: regular expression")).toMatchObject({ setting: null, changeable: false, place: "Find in page" });
    // Every shortcut Settings has is in the list once, by its setting.
    const settings = rows.flatMap((r) => (r.setting ? [r.setting] : []));
    expect(new Set(settings).size).toBe(settings.length);
  });

  it("is warned about in the desktop app's Settings, saying where the other key works", async () => {
    useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null } });
    setHost(createHost("0.1.1", true));
    const row = await rawRow("Mod+Alt+KeyR");
    expect(row).toContain('Same key as "Find in page: regular expression", which works only in Find in page.');
    expect(row).toContain('Same key as "Search panel: regular expression", which works only in Search panel.');
    expect(await rawRow("Mod+KeyT")).toContain('Same key as "Show tasks", which can\'t be changed. This shortcut runs instead.');
  });

  it("no default shortcut has a fixed palette or menu key; two share a key of one place", () => {
    const shared = ALL_SHORTCUTS.flatMap((s) => {
      const code = getShortcutCode(DEFAULT_SETTINGS, s.id);
      return code ? fixedKeysOn(code).map((u) => [s.id, u.place]) : [];
    });
    // ⌘B is bold while the editor shows markdown, as in other editors.
    expect(shared).toEqual([
      ["toggleSidebar", "Writing markdown"],
      ["focusFilter", "Tables from CSV and TSV"],
    ]);
  });

  it("gives the key to the picked shortcut in the window, so the fixed one no longer shows it", () => {
    expect(keysOf(commandById("tasks")!)).toEqual(["⌘KeyT"]); // no keyboard labels loaded here
    useSettings.setState({ settings: { ...DEFAULT_SETTINGS, shortcutBindings: { ...DEFAULT_SETTINGS.shortcutBindings, toggleRaw: "Mod+KeyT" } } });
    expect(keysOf(commandById("tasks")!)).toEqual([]);
    expect(keysOf(commandById("raw")!)).toEqual(["⌘KeyT"]); // no keyboard labels loaded here
  });

  it("shows the standard Mac menu keys in Help, and warns about them in Settings", async () => {
    const rows = shortcutRows().filter((r) => r.title.startsWith("Mac menu keys:"));
    expect(rows.map((r) => r.title)).toEqual(ROLE_MENU_ITEMS.map((i) => `Mac menu keys: ${i.title.toLowerCase()}`));
    expect(rows.every((r) => r.keys.length === 1)).toBe(true);
    expect(shortcutList(DEFAULT_SETTINGS).find((r) => r.title === "Mac menu keys: quit filemark")).toMatchObject({ keys: ["⌘Q"], place: null, changeable: false });
    useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null } });
    setHost(createHost("0.1.1", true));
    expect(await rawRow("Mod+KeyQ")).toContain('Same key as the menu item "Quit Filemark".');
  });

  it("is not warned about in the extension", async () => {
    expect(await rawRow("Mod+Alt+KeyR")).not.toContain("works only in");
  });
});

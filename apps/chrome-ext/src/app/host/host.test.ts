import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_THEME } from "@filemark/core";

// Stands in for IndexedDB, which Node doesn't have.
const idb = vi.hoisted(() => new Map<string, unknown>());
vi.mock("../adapters/idbStorage", () => ({
  idbStorage: {
    get: async (key: string) => idb.get(key) ?? null,
    set: async (key: string, value: unknown) => void idb.set(key, value),
    delete: async (key: string) => void idb.delete(key),
  },
}));

import { arm, takeFrozen } from "../renderGuard";
import { DEFAULT_SETTINGS, useSettings } from "../settings";
import { useLibrary } from "../store";
import { chromeHost } from "./chromeHost";
import { getHost, hostStorage, setHost, type Host } from ".";

type Changes = Record<string, { newValue?: unknown }>;

function fakeChrome() {
  const listeners: ((changes: Changes, area: string) => void)[] = [];
  const area = () => {
    const data: Record<string, unknown> = {};
    return {
      data,
      get: async (key: string) => (key in data ? { [key]: data[key] } : {}),
      set: async (items: Record<string, unknown>) => void Object.assign(data, items),
      remove: async (key: string) => void delete data[key],
    };
  };
  const storage = {
    local: area(),
    sync: area(),
    onChanged: { addListener: (l: (typeof listeners)[number]) => void listeners.push(l) },
  };
  vi.stubGlobal("chrome", { storage });
  return { ...storage, emit: (changes: Changes, name: string) => listeners.forEach((l) => l(changes, name)) };
}

/** Another app's host that keeps everything in memory. */
function memoryHost() {
  const saved = { theme: null as unknown, settings: null as unknown, storage: new Map<string, unknown>() };
  const host: Host = {
    ...chromeHost,
    theme: { get: async () => null, set: async (v) => void (saved.theme = v) },
    settings: { get: async () => null, set: async (v) => void (saved.settings = v) },
    storage: {
      get: async <T,>(key: string) => (saved.storage.get(key) as T) ?? null,
      set: async (key, value) => void saved.storage.set(key, value),
      delete: async (key) => void saved.storage.delete(key),
    },
    guard: () => null,
  };
  return { host, saved };
}

beforeEach(() => {
  idb.clear();
  setHost(chromeHost);
  useLibrary.setState({ theme: DEFAULT_THEME });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
});
afterEach(() => vi.unstubAllGlobals());

// These keys hold what people saved with earlier versions, so they can't change.
describe("the extension's own host", () => {
  it("is used when nobody sets another one", () => {
    expect(getHost()).toBe(chromeHost);
  });

  it("reads the theme and settings an earlier version saved", async () => {
    const chrome = fakeChrome();
    chrome.local.data["lib:theme"] = { mode: "sepia" };
    chrome.sync.data["fv:settings"] = { sidebar: { foldersFirst: false } };
    await useLibrary.getState().hydrateTheme();
    await useSettings.getState().hydrate();
    expect(useLibrary.getState().theme).toEqual({ ...DEFAULT_THEME, mode: "sepia" });
    expect(useSettings.getState().settings.sidebar.foldersFirst).toBe(false);
    expect(useSettings.getState().settings.formats).toEqual(DEFAULT_SETTINGS.formats);
  });

  it("saves them in the same places", async () => {
    const chrome = fakeChrome();
    await useLibrary.getState().setTheme({ mode: "dark" });
    await useSettings.getState().setFormat("json", false);
    expect(chrome.local.data["lib:theme"]).toMatchObject({ mode: "dark" });
    expect(chrome.sync.data["fv:settings"]).toMatchObject({ formats: { json: false } });
  });

  it("moves a theme out of IndexedDB, where old versions kept it", async () => {
    const chrome = fakeChrome();
    idb.set("lib:theme", { mode: "neon" });
    await useLibrary.getState().hydrateTheme();
    expect(useLibrary.getState().theme.mode).toBe("neon");
    expect(chrome.local.data["lib:theme"]).toEqual({ mode: "neon" });
  });

  it("falls back to IndexedDB without chrome.storage", async () => {
    await useLibrary.getState().setTheme({ mode: "dark" });
    expect(idb.get("lib:theme")).toMatchObject({ mode: "dark" });
    expect(await chromeHost.theme.get()).toMatchObject({ mode: "dark" });
  });

  it("follows settings changed on the options page", async () => {
    const chrome = fakeChrome();
    await useSettings.getState().hydrate();
    chrome.emit({ "fv:settings": { newValue: { sidebar: { foldersFirst: false } } } }, "local");
    expect(useSettings.getState().settings.sidebar.foldersFirst).toBe(true);
    chrome.emit({ "fv:settings": { newValue: { sidebar: { foldersFirst: false } } } }, "sync");
    expect(useSettings.getState().settings.sidebar.foldersFirst).toBe(false);
  });
});

describe("another host", () => {
  it("gets everything the shell saves; the browser's storage gets nothing", async () => {
    const chrome = fakeChrome();
    const { host, saved } = memoryHost();
    setHost(host);
    await useLibrary.getState().setTheme({ mode: "dark" });
    await useSettings.getState().setFormat("csv", false);
    await hostStorage.set("k", 1);
    expect(saved.theme).toMatchObject({ mode: "dark" });
    expect(saved.settings).toMatchObject({ formats: { csv: false } });
    expect(await hostStorage.get("k")).toBe(1);
    expect([chrome.local.data, chrome.sync.data, idb.size]).toEqual([{}, {}, 0]);
  });

  it("can turn the render guard off", async () => {
    fakeChrome();
    setHost(memoryHost().host);
    await arm("a", "a.md");
    expect(await takeFrozen("a")).toBeNull();
  });
});

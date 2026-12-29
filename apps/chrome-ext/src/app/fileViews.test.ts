import { beforeEach, expect, it, vi } from "vitest";

// Stands in for IndexedDB, which Node doesn't have.
const idb = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./adapters/idbStorage", () => ({
  idbStorage: {
    get: async (key: string) => idb.get(key) ?? null,
    set: async (key: string, value: unknown) => void idb.set(key, value),
    delete: async (key: string) => void idb.delete(key),
  },
}));

import { chromeHost } from "./host/chromeHost";
import { setHost } from "./host";
import { activeView, KEYS, useLibrary, viewOfFile } from "./store";

const lib = () => useLibrary.getState();
const view = (id: string) => viewOfFile(lib(), id);
const show = (id: string | null) => useLibrary.setState({ activeFileId: id });
const stored = () => idb.get(KEYS.views);
/** The page is loaded again: only what was stored is left. */
async function reload(): Promise<void> {
  useLibrary.setState({ fileViews: {}, hydrated: false });
  await lib().hydrate();
}

beforeEach(() => {
  idb.clear();
  setHost(chromeHost);
  useLibrary.setState({ fileViews: {}, activeFileId: null });
});

it("switching one file leaves the others as they are", () => {
  show("a");
  lib().setViewMode("raw");
  show("b");
  expect(activeView(lib())).toBe("rendered");
  lib().setViewMode("github");
  show("a");
  expect(activeView(lib())).toBe("raw");
  expect(view("b")).toBe("github");
});

it("each file comes back in its view after a reload", async () => {
  show("a");
  lib().setViewMode("raw");
  await vi.waitFor(() => expect(stored()).toEqual({ a: "raw" }));
  await reload();
  expect([view("a"), view("b")]).toEqual(["raw", "rendered"]);
  show("a");
  lib().setViewMode("rendered");
  await vi.waitFor(() => expect(stored()).toEqual({}));
});

it("a page that shows one file only gets its view too, and keeps a switch made meanwhile", async () => {
  idb.set(KEYS.views, { a: "github", b: "raw" });
  const reading = lib().hydrateFileViews();
  lib().setFileViews({ b: "github" });
  await reading;
  expect([view("a"), view("b")]).toEqual(["github", "github"]);
});

it("the one setting for all files that earlier versions saved is not used", async () => {
  idb.set(KEYS.ui, { viewMode: "raw", tocOpen: true });
  await reload();
  show("a");
  expect(activeView(lib())).toBe("rendered");
});

it("keeps what another tab of the browser stored", async () => {
  idb.set(KEYS.views, { other: "raw" });
  lib().setFileViews({ a: "github" });
  lib().setFileViews({ b: "raw" });
  await vi.waitFor(() => expect(stored()).toEqual({ other: "raw", a: "github", b: "raw" }));
});

it("does nothing without a file", async () => {
  lib().setViewMode("raw");
  await Promise.resolve();
  expect(lib().fileViews).toEqual({});
  expect(stored()).toBeUndefined();
});

it("forgets the file switched longest ago first when there are very many", () => {
  lib().setFileViews(Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`f:${i}`, "raw" as const])));
  // Switched again, so it is the newest.
  lib().setFileViews({ "f:0": "github" });
  lib().setFileViews({ last: "raw" });
  expect(Object.keys(lib().fileViews)).toHaveLength(500);
  expect([view("f:0"), view("f:1"), view("last")]).toEqual(["github", "rendered", "raw"]);
});

it("clearing the library clears the views", async () => {
  lib().setFileViews({ a: "raw" });
  await vi.waitFor(() => expect(stored()).toEqual({ a: "raw" }));
  await lib().clearAll();
  expect(lib().fileViews).toEqual({});
  expect(stored()).toEqual({});
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";

// Files opened before the extension was there stayed plain text until a reload.

type Heard = (...args: unknown[]) => unknown;
const heard: Record<string, Heard> = {};
const executeScript = vi.fn(async () => []);
const FILE = { id: 7, status: "complete", url: "file:///tmp/a.md" };
let fileAccess = true;

/** Any part of `chrome` that is not named here takes every call and gives nothing. */
function stub(named: Record<string, unknown>, path = "chrome"): unknown {
  return new Proxy(function () {}, {
    get: (_t, key) => {
      if (typeof key !== "string" || key === "then") return undefined;
      const at = `${path}.${key}`;
      if (at in named) return named[at];
      if (key === "addListener") return (fn: Heard) => void (heard[path] = fn);
      return stub(named, at);
    },
    apply: () => Promise.resolve({}),
  });
}

beforeEach(async () => {
  vi.resetModules();
  executeScript.mockClear();
  fileAccess = true;
  vi.stubGlobal("chrome", stub({
    "chrome.tabs.query": async (q: { url?: string }) => (q.url === "file:///*" ? [FILE, { ...FILE, id: 8, url: "file:///tmp/a.txt" }, { ...FILE, id: 9, status: "loading" }] : []),
    "chrome.extension.isAllowedFileSchemeAccess": async () => fileAccess,
    "chrome.scripting.executeScript": executeScript,
    "chrome.runtime.getURL": (path: string) => path,
  }));
  await import("./service-worker");
});
afterEach(() => void vi.unstubAllGlobals());

const settle = () => new Promise((done) => setTimeout(done, 20));
const taken = () => (executeScript.mock.calls as unknown as [{ target: { tabId: number } }][]).map(([c]) => c.target.tabId);

it("shows files that were open before Filemark was installed", async () => {
  heard["chrome.runtime.onInstalled"]!({ reason: "install" });
  await settle();
  expect(taken()).toEqual([7]);
});

it("shows a page that asks for it, and says it heard", async () => {
  const answer = vi.fn();
  heard["chrome.runtime.onMessage"]!({ type: "fv:take-over" }, { tab: { id: 3 }, url: FILE.url }, answer);
  await settle();
  expect(answer).toHaveBeenCalledWith(true);
  expect(taken()).toEqual([3]);
});

it("takes nothing when Filemark may not read files", async () => {
  fileAccess = false;
  heard["chrome.runtime.onInstalled"]!({ reason: "install" });
  await settle();
  expect(taken()).toEqual([]);
});

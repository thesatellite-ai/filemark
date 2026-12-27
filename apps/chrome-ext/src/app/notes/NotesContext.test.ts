// @vitest-environment jsdom
//
// Regression coverage for the highlight-clear path. The bug that shipped:
// NotesContext's repaint effect early-returned `if (notes.length === 0)` BEFORE
// calling rebuild(), so deleting the last note (or Clear) left the CSS highlight
// painted forever — only adding a fresh note (which replaces the highlight set)
// appeared to "move" it. These tests lock in: removing the last note and
// clearing both un-paint the highlight; removing one of several repaints the
// rest.

import { createElement as h } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { noteFileMoved, NotesProvider, useNotes } from "./NotesContext";
import { HIGHLIGHT_NAME, BODY_SELECTOR } from "./constants";
import type { Note, NotesApi, NotesStore } from "./types";

// React 19 requires this flag for act() outside a test renderer.
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// --- Minimal CSS Custom Highlight API mock (jsdom has none) -----------------
// A Map satisfies the .set(name, hl) / .delete(name) / .has(name) we use.
class FakeHighlight {
  ranges: Range[];
  constructor(...ranges: Range[]) {
    this.ranges = ranges;
  }
}
function installHighlightApi() {
  (globalThis as unknown as { Highlight: unknown }).Highlight = FakeHighlight;
  (globalThis as unknown as { CSS: unknown }).CSS = { highlights: new Map() };
}
const highlights = () =>
  (globalThis as unknown as { CSS: { highlights: Map<string, unknown> } }).CSS.highlights;

// requestAnimationFrame is only used by the MutationObserver path; polyfill so
// the effect's cleanup (cancelAnimationFrame) doesn't throw in jsdom.
if (typeof globalThis.requestAnimationFrame !== "function") {
  globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
    setTimeout(() => cb(0), 0) as unknown as number) as typeof requestAnimationFrame;
  globalThis.cancelAnimationFrame = ((id: number) =>
    clearTimeout(id)) as typeof cancelAnimationFrame;
}

let container: HTMLElement;
let root: Root;
let api: NotesApi;

function Capture() {
  api = useNotes();
  return null;
}

function mount() {
  // Body the highlight engine reads quotes from.
  document.body.innerHTML =
    `<article class="${BODY_SELECTOR.slice(1)}"><p>alpha beta gamma delta epsilon</p></article>` +
    `<div id="root"></div>`;
  container = document.getElementById("root")!;
  root = createRoot(container);
  act(() => {
    root.render(
      h(NotesProvider, {
        fileId: "f1",
        fileName: "f1.md",
        children: h(Capture),
      }),
    );
  });
}

beforeEach(() => {
  installHighlightApi();
  mount();
});

afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = "";
});

describe("NotesContext — highlight clears when notes empty", () => {
  it("removing the LAST note un-paints the highlight", () => {
    let id = "";
    act(() => {
      id = api.add({ quote: "beta gamma", heading: "", line: "", anchorIndex: 0 });
    });
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(true);

    act(() => api.remove(id));
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(false);
  });

  it("Clear un-paints the highlight even with multiple notes", () => {
    act(() => {
      api.add({ quote: "alpha", heading: "", line: "", anchorIndex: 0 });
      api.add({ quote: "delta epsilon", heading: "", line: "", anchorIndex: 12 });
    });
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(true);

    act(() => api.clear());
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(false);
  });

  it("removing ONE of several keeps the highlight painted for the rest", () => {
    let first = "";
    act(() => {
      first = api.add({ quote: "alpha", heading: "", line: "", anchorIndex: 0 });
      api.add({ quote: "gamma", heading: "", line: "", anchorIndex: 11 });
    });
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(true);

    act(() => api.remove(first));
    // Still one note left → highlight stays.
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(true);
  });
});

/** What a host keeps, by file; replies and resolved marks are the store's own. */
function fakeStore(start: Record<string, Note[]>) {
  const files = new Map(Object.entries(start));
  const listeners = new Set<() => void>();
  let ids = 0;
  const store: NotesStore = {
    load: vi.fn(async (id: string) => structuredClone(files.get(id) ?? [])),
    save: vi.fn(async (id: string, notes: readonly Note[]) => {
      const old = files.get(id) ?? [];
      files.set(id, notes.map((n) => ({ ...n, replies: old.find((o) => o.id === n.id)?.replies ?? [], resolved: old.find((o) => o.id === n.id)?.resolved ?? false })));
    }),
    resolve: vi.fn(async (id: string, on: boolean) => {
      for (const list of files.values()) for (const n of list) if (n.id === id) n.resolved = on;
    }),
    subscribe: (l) => (listeners.add(l), () => listeners.delete(l)),
    newId: () => `n-${++ids}`,
  };
  return { store, files, changed: () => listeners.forEach((l) => l()) };
}
const kept = (id: string, quote: string, more: Partial<Note> = {}): Note => ({ id, quote, heading: "Plan", line: "3", anchorIndex: 0, text: `about ${quote}`, replies: [], resolved: false, ...more });
const show = (fileId: string, store: NotesStore) => act(async () => root.render(h(NotesProvider, { fileId, fileName: fileId, store, children: h(Capture) })));

describe("NotesContext with a store", () => {
  it("shows each file's kept notes, and keeps every change", async () => {
    const { store, files } = fakeStore({ a: [kept("n-a", "alpha")], b: [kept("n-b", "beta")] });
    await show("a", store);
    expect(api.kept).toBe(true);
    expect(api.notes.map((n) => n.id)).toEqual(["n-a"]);
    await act(async () => api.update("n-a", "say more"));
    let added = "";
    await act(async () => {
      added = api.add({ quote: "gamma", heading: "", line: "", anchorIndex: 0 });
    });
    expect(files.get("a")!.map((n) => [n.id, n.text])).toEqual([["n-a", "say more"], [added, ""]]);
    await show("b", store);
    expect(api.notes.map((n) => n.id)).toEqual(["n-b"]);
    await show("a", store);
    expect(api.notes.map((n) => n.id)).toEqual(["n-a", added]);
  });

  it("never wipes kept notes when one is added before they are read", async () => {
    const { store, files } = fakeStore({ a: [kept("n-a", "alpha")] });
    let release = () => {};
    vi.mocked(store.load).mockImplementationOnce((id) => new Promise((done) => (release = () => done(structuredClone(files.get(id)!)))));
    await show("a", store);
    expect(api.ready()).toBe(false);
    await act(async () => void api.add({ quote: "beta", heading: "", line: "", anchorIndex: 0 }));
    expect(store.save).not.toHaveBeenCalled();
    await act(async () => release());
    expect(api.ready()).toBe(true);
    expect(files.get("a")!.map((n) => n.quote)).toEqual(["alpha", "beta"]);
  });

  it("shows replies as they come; a resolved note has no highlight and can be opened again", async () => {
    const { store, files, changed } = fakeStore({ a: [kept("n-a", "alpha")] });
    await show("a", store);
    files.get("a")![0]!.replies = [{ text: "Moved up", at: 1 }];
    await act(async () => changed());
    expect(api.buildExport()).toContain("Moved up");
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(true);
    await act(async () => api.resolve("n-a", true));
    expect(files.get("a")![0]!.resolved).toBe(true);
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(false);
    expect(api.buildExport()).toContain("(resolved)");
    await act(async () => api.resolve("n-a", false));
    expect(highlights().has(HIGHLIGHT_NAME)).toBe(true);
  });

  it("keeps the notes in place when the shown file gets another name", async () => {
    const { store, files } = fakeStore({ a: [kept("n-a", "alpha")] });
    await show("a", store);
    files.set("c", files.get("a")!);
    noteFileMoved("a", "c");
    await show("c", store);
    expect(api.notes.map((n) => n.id)).toEqual(["n-a"]);
    await act(async () => api.update("n-a", "still here"));
    expect(files.get("c")![0]!.text).toBe("still here");
  });
});

import { act, createElement, useLayoutEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SCROLL_CLAIM_EVENT } from "@filemark/core";
import { useLineAcrossViews } from "@/app/shell/viewSwitch";

// A file left in one view and shown again in the other (the view was switched
// in another tab) came back at another line: its place is kept as a scroll
// position, and the views have other heights. jsdom lays nothing out, so each
// line is ROW[view] high here.

const ROW = { rendered: 30, raw: 20 } as const;
type Mode = keyof typeof ROW | "github";
const LINES = 400;
const VIEW = 600;
const TEXT = "x\n".repeat(LINES);
const rowPx = (mode: string): number => ROW[mode as keyof typeof ROW] ?? 25;

let scroller: HTMLElement;
let root: Root;
let scrollTop: number;
/** The host's saved positions. */
let saved: Record<string, number>;

/** What the viewer draws, with the host's own put-back after it. */
function Document({ file, mode }: { file: string; mode: Mode }) {
  const view = useRef<HTMLDivElement | null>(null);
  const text = useRef<string | null>(TEXT);
  useLineAcrossViews(file, mode, true, view, text);
  useLayoutEffect(() => void (scroller.scrollTop = saved[file] ?? 0), [file]);
  const lines = Array.from({ length: LINES }, (_, i) => createElement("p", { key: i, ...(mode === "raw" ? { className: "line" } : mode === "rendered" ? { "data-line": i + 1 } : {}) }, "x"));
  return createElement("div", { key: `${file}:${mode}`, ref: view, "data-fv-file": file, "data-mode": mode, ...(mode === "raw" && { "data-fv-raw": "" }) }, lines);
}
const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 80))));
async function show(file: string, mode: Mode): Promise<void> {
  await act(async () => root.render(createElement(Document, { file, mode })));
  await settle();
}
/** The reader scrolls to a line. */
const readAt = (line: number, mode: Mode) =>
  act(async () => {
    scroller.dispatchEvent(new WheelEvent("wheel"));
    scroller.scrollTop = (line - 1) * rowPx(mode);
  });
const lineShown = (mode: Mode): number => scrollTop / rowPx(mode) + 1;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scrollTop = 0;
  saved = {};
  document.body.innerHTML = "<div data-fv-viewer-scroll></div>";
  scroller = document.body.firstElementChild as HTMLElement;
  root = createRoot(scroller);
  const mode = (): string => scroller.querySelector<HTMLElement>("[data-mode]")?.dataset.mode ?? "";
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (this === scroller) return new DOMRect(0, 0, 800, VIEW);
    const px = rowPx(mode());
    if (this.tagName !== "P") return new DOMRect(0, -scrollTop, 800, LINES * px);
    return new DOMRect(0, [...this.parentElement!.children].indexOf(this) * px - scrollTop, 800, px);
  });
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEW },
    scrollHeight: { get: () => LINES * rowPx(mode()) },
    scrollTop: {
      get: () => scrollTop,
      set: (v: number) => {
        scrollTop = Math.max(0, Math.min(v, LINES * rowPx(mode()) - VIEW));
        saved[scroller.querySelector<HTMLElement>("[data-fv-file]")!.dataset.fvFile!] = scrollTop;
      },
    },
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

for (const [from, to] of [["raw", "rendered"], ["rendered", "raw"]] as const) {
  // The last one is past the end of the lower view when it is put back.
  for (const line of [120, 350]) {
    it(`left in ${from} at line ${line}, back in ${to}: the same line`, async () => {
      await show("a", from);
      await readAt(line, from);
      await show("b", from);
      await show("b", to);
      await show("a", to);
      expect(lineShown(to)).toBe(line);
    });
  }
}

it("back in the view it was left in: the host's position holds", async () => {
  await show("a", "raw");
  await readAt(120, "raw");
  await show("b", "raw");
  await show("b", "rendered");
  await show("b", "raw");
  await show("a", "raw");
  expect(lineShown("raw")).toBe(120);
});

it("a file sent to its top meanwhile stays there", async () => {
  await show("a", "raw");
  await readAt(120, "raw");
  await show("b", "rendered");
  saved.a = 0;
  await show("a", "rendered");
  expect(scrollTop).toBe(0);
});

it("a place in a view without lines replaces the one before", async () => {
  await show("a", "raw");
  await readAt(120, "raw");
  await show("b", "github");
  await show("a", "github");
  await readAt(200, "github");
  const top = scrollTop;
  await show("b", "rendered");
  await show("a", "rendered");
  expect(scrollTop).toBe(top);
});

it("left for a page with no document (the editor, Settings)", async () => {
  await show("a", "raw");
  await readAt(120, "raw");
  const kept = saved.a!;
  await act(async () => root.render(null));
  saved.a = kept;
  await show("a", "rendered");
  expect(lineShown("rendered")).toBe(120);
});

// A long document's body, once its file is read, holds the place it showed
// before the read, and says so with a claim that is no jump. The line it was
// left at goes before that; a real jump goes before both.
it.each([
  { claim: "the body's own place", detail: { keepsPlace: true }, back: 120 },
  { claim: "a jump", detail: null, back: 300 },
])("back in the other view, then $claim", async ({ detail, back }) => {
  await show("a", "raw");
  await readAt(120, "raw");
  await show("b", "raw");
  await show("b", "rendered");
  await act(async () => root.render(createElement(Document, { file: "a", mode: "rendered" })));
  await act(async () => {
    // Once the line is held.
    for (let i = 0; i < 3; i++) await new Promise((done) => requestAnimationFrame(done));
    scroller.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT, { detail }));
    let held = true;
    scroller.addEventListener(SCROLL_CLAIM_EVENT, () => (held = false), { once: true });
    for (let i = 0; i < 10; i++) {
      if (held) scroller.scrollTop = 299 * ROW.rendered;
      await new Promise((done) => requestAnimationFrame(done));
    }
  });
  await settle();
  expect(lineShown("rendered")).toBeCloseTo(back, 0);
});

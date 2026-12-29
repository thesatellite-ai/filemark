import { act, createElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SCROLL_CLAIM_EVENT, ThemeProvider, type StorageAdapter } from "@filemark/core";
import { MDXViewer } from "../../../../packages/mdx-viewer/src/MDXViewer";
import { readSections } from "../../../../packages/mdx-viewer/src/readSections";
import { SectionedBody } from "../../../../packages/mdx-viewer/src/SectionedBody";

// Leaving a tab and coming back showed another chapter: the host keeps the
// place as a scroll position, and the page above it was taller by then (its
// code got its colours). jsdom lays nothing out, so a small layout of our own
// stands in: blocks one below the other, each code block `codePx` high.

vi.setConfig({ testTimeout: 30_000 });
const VIEW = 600;
const TEXT_PX = 30;
let codePx: number;

let scroller: HTMLElement;
let root: Root;
let scrollTop: number;
let saved: number;
let kept: Record<string, unknown>;
/** Lets the reading worker answer. */
let answer: () => void;

const storage: StorageAdapter = {
  get: async <T,>(key: string) => (kept[key] as T) ?? null,
  set: async (key, value) => void (kept[key] = structuredClone(value)),
  delete: async (key) => void delete kept[key],
};

/** The blocks one below the other: those of the body, or of its sections. */
const blocksOf = (): HTMLElement[] =>
  [...scroller.querySelectorAll<HTMLElement>(".fv-mdx-body > *, .fv-section > *, .fv-section-box")].filter(
    (el) => el.className === "fv-section-box" || (el.className !== "fv-section" && !el.querySelector(".fv-section") && !el.parentElement!.closest(".fv-section-box")),
  );
const heightOf = (el: HTMLElement): number => (el.style.height ? parseFloat(el.style.height) : el.matches("pre") || el.querySelector("pre") ? codePx : el.textContent ? TEXT_PX : 0);
function rectOf(el: Element): DOMRect {
  if (el === scroller) return new DOMRect(0, 0, 800, VIEW);
  let y = -scrollTop;
  for (const b of blocksOf()) {
    const h = heightOf(b);
    if (b.contains(el)) return new DOMRect(0, y, 800, h);
    y += h;
  }
  return new DOMRect(0, 0, 0, 0);
}
const pageHeight = (): number => blocksOf().reduce((sum, b) => sum + heightOf(b), 0);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  codePx = 40;
  scrollTop = 0;
  saved = 0;
  kept = {};
  document.body.innerHTML = `<div style="overflow-y: auto"></div>`;
  scroller = document.body.firstElementChild as HTMLElement;
  root = createRoot(scroller);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return rectOf(this);
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList);
  Range.prototype.getBoundingClientRect = function (this: Range) {
    return rectOf(this.startContainer.parentElement!);
  };
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEW },
    scrollHeight: { get: pageHeight },
    scrollTop: {
      get: () => scrollTop,
      set: (v: number) => {
        const to = Math.max(0, Math.min(v, pageHeight() - VIEW));
        if (to === scrollTop) return;
        scrollTop = to;
        scroller.dispatchEvent(new Event("scroll"));
      },
    },
  });
  // The host saves the position at each scroll.
  scroller.addEventListener("scroll", () => void (saved = scrollTop));
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      constructor() {
        setTimeout(() => this.onmessage?.({ data: { kind: "ready" } }));
      }
      postMessage(q: Parameters<typeof readSections>[0]) {
        // Not the worker that colours code: that one never answers here.
        if (!("ownTags" in q)) return;
        answer = () => {
          const { sections, headings, groups } = readSections(q);
          this.onmessage?.({ data: { kind: "plan", sections, headings } });
          groups.forEach((nodes, index) => this.onmessage?.({ data: { kind: "section", index, nodes, text: "" } }));
        };
      }
      terminate() {}
    },
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const after = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
/** Paragraph i is on line 6i + 1, its code on the lines after. */
const doc = Array.from({ length: 300 }, (_, i) => `Words of paragraph ${i}.\n\n\`\`\`ts\nstep(${i})\n\`\`\`\n`).join("\n");
const lineOf = (i: number): number => 6 * i + 1;
/** Where paragraph i is on the screen. */
const topOf = (i: number): number => scroller.querySelector(`p[data-line="${lineOf(i)}"]`)!.getBoundingClientRect().top;

let files = 0;
beforeEach(() => void files++);
const draw = (node: ReactNode) => act(async () => root.render(createElement(ThemeProvider, null, node)));
const file = () => ({ id: `file-${files}`, name: "a.md", ext: "md" });
const whole = () => createElement(MDXViewer, { key: "doc", content: doc, file: file(), storage } as never);
const readText = () => `${doc}\n\nEnd of file ${files}.`;
const sectioned = () =>
  createElement("div", { key: "doc", className: "fv-mdx-body" }, createElement(SectionedBody, { text: readText(), lineOffset: 0, ownTags: none, glossaryTerms: noTerms, components: parts, onHeadings: () => {}, placeKey: `file-${files}`, storage } as never));
const none = new Set<string>();
const noTerms = new Map<string, string>();
const parts = {};

/** A jump: the scroll is claimed, then the page moved. */
const jumpTo = (i: number) =>
  act(async () => {
    scroller.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
    scroller.scrollTop += topOf(i);
  });
/** A jump, and another tab at once: no timer runs in between. */
async function jumpAndLeave(i: number): Promise<void> {
  await act(async () => {
    scroller.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
    scroller.scrollTop += topOf(i);
    flushSync(() => root.render(createElement(ThemeProvider, null, createElement("p", { key: "other" }, "Another file"))));
  });
  scrollTop = 0;
}
/** Another tab: the document goes, a short page stands in its place. */
async function leave(): Promise<void> {
  const left = saved;
  await draw(createElement("p", { key: "other" }, "Another file"));
  scrollTop = 0;
  saved = left;
}
/** Back: the document is drawn and the host puts back the saved position. */
async function comeBack(node: ReactNode): Promise<void> {
  const top = saved;
  await draw(node);
  await act(async () => void (scroller.scrollTop = top));
  await after(50);
}

describe("a document drawn whole", () => {
  it("shows the same line when the code above it was coloured meanwhile", async () => {
    await draw(whole());
    await jumpTo(200);
    await after(300);
    await leave();
    codePx = 90;
    await comeBack(whole());
    expect(topOf(200)).toBe(0);
  });

  it("left right after a jump, before its place was noted by the timer", async () => {
    await draw(whole());
    await jumpAndLeave(200);
    codePx = 90;
    await comeBack(whole());
    expect(topOf(200)).toBe(0);
  });

  it("left when the page has changed since the last scroll event", async () => {
    await draw(whole());
    await jumpTo(200);
    // The browser keeps the text in place; its scroll event is still to come.
    codePx = 50;
    scrollTop += 200 * 10;
    expect(topOf(200)).toBe(0);
    await leave();
    codePx = 90;
    await comeBack(whole());
    expect(topOf(200)).toBe(0);
  });

  it("is held there while the page above still grows", async () => {
    await draw(whole());
    await jumpTo(200);
    await leave();
    await comeBack(whole());
    codePx = 90;
    await after(100);
    expect(topOf(200)).toBe(0);
  });

  it("the same line again and again", async () => {
    await draw(whole());
    await jumpTo(150);
    for (const px of [60, 45, 90, 40]) {
      await leave();
      codePx = px;
      await comeBack(whole());
      expect(topOf(150)).toBe(0);
    }
  });

  it("after a restart, from the host's storage", async () => {
    kept[`file-${files}:reading-place`] = { top: 7000, line: lineOf(100), offset: 5, at: { line: lineOf(100), offset: 5 } };
    saved = 7000;
    await comeBack(whole());
    expect(topOf(100)).toBe(5);
  });

  it("drawn twice on the way back, before the host put back its position", async () => {
    await draw(whole());
    await jumpTo(200);
    await leave();
    codePx = 90;
    const left = saved;
    await draw(whole());
    await leave();
    saved = left;
    await comeBack(whole());
    expect(topOf(200)).toBe(0);
  });

  it("a move by the reader ends it", async () => {
    await draw(whole());
    await jumpTo(200);
    await leave();
    codePx = 90;
    await comeBack(whole());
    await act(async () => {
      scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
      scroller.scrollTop = 1200;
    });
    await after(100);
    expect(scrollTop).toBe(1200);
  });

  it("a jump asked for on the way back wins", async () => {
    await draw(whole());
    await jumpTo(200);
    await leave();
    codePx = 90;
    await draw(whole());
    await jumpTo(20);
    await after(100);
    expect(topOf(20)).toBe(0);
  });

  it("another position put back by the host is left alone", async () => {
    await draw(whole());
    await jumpTo(200);
    await leave();
    codePx = 90;
    saved = 3000;
    await comeBack(whole());
    expect(scrollTop).toBe(3000);
  });
});

describe("a long document drawn by section", () => {
  it("left right after a jump: the same line", async () => {
    await draw(sectioned());
    await after(20);
    await act(async () => answer());
    await jumpAndLeave(200);
    codePx = 90;
    await comeBack(sectioned());
    expect(topOf(200)).toBe(0);
  });

  it("left while it is still read: the same line", async () => {
    await draw(sectioned());
    await after(20);
    await jumpAndLeave(200);
    codePx = 90;
    await comeBack(sectioned());
    await act(async () => answer());
    await after(50);
    expect(topOf(200)).toBe(0);
  });
});

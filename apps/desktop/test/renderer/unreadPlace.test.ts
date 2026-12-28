import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ThemeProvider, type StorageAdapter } from "@filemark/core";
import { CodeBlock } from "../../../../packages/mdx-viewer/src/CodeBlock";
import { readSections } from "../../../../packages/mdx-viewer/src/readSections";
import { SectionedBody } from "../../../../packages/mdx-viewer/src/SectionedBody";

// A big file loaded again deep in it showed a blank page until all of it was
// read. jsdom lays nothing out, so a small layout of our own stands in: blocks
// one below the other, a line of text 20 px high.

vi.setConfig({ testTimeout: 30_000 });
const VIEW = 600;
const LINE_PX = 20;
const GAP = 10;
const INLINE = new Set(["A", "B", "BR", "CODE", "EM", "I", "SPAN", "STRONG"]);

let host: HTMLElement;
let scroller: HTMLElement;
let root: Root;
let scrollTop: number;
/** Tops and bottoms from the top of the page, and what they were made for. */
let rects: Map<Element, [top: number, bottom: number]>;
let changes: MutationObserver;
let kept: Record<string, unknown>;
/** Lets the reading worker answer. */
let answer: () => void;

const storage: StorageAdapter = {
  get: async <T,>(key: string) => (kept[key] as T) ?? null,
  set: async (key, value) => void (kept[key] = structuredClone(value)),
  delete: async (key) => void delete kept[key],
};

/** Lays `el` out from `top`; gives its bottom. */
function lay(el: HTMLElement, top: number): number {
  const set = (bottom: number): number => (rects.set(el, [top, bottom]), bottom);
  if (el.hasAttribute("data-fv-find-skip") && !el.hasAttribute("data-fv-piece")) return set(top);
  const blocks = [...el.children].filter((c): c is HTMLElement => !INLINE.has(c.tagName) && c.tagName !== "BUTTON" && c.tagName !== "INPUT");
  if (el.style.height) {
    const height = parseFloat(el.style.height);
    for (const c of blocks) {
      if (!c.hasAttribute("data-fv-piece")) continue;
      const own = lay(c, 0);
      lay(c, c.style.bottom === "0px" || c.style.bottom === "0" ? top + height - own : top + (parseFloat(c.style.top) || 0));
    }
    return set(top + height);
  }
  if (el.tagName === "PRE") return set(top + LINE_PX * (el.textContent ?? "").trimEnd().split("\n").length);
  if (!blocks.length) return set(top + (el.textContent ? LINE_PX : 0));
  let y = top;
  for (const c of blocks) y = lay(c, y) + (c.tagName === "TR" || c.style.height || c.className === "fv-section" ? 0 : GAP);
  return set(y);
}
/** Laid out again only when something changed: these files are long. */
function layout(): void {
  if (!changes.takeRecords().length && rects.size) return;
  rects.clear();
  lay(host, 0);
}
const contentHeight = (): number => (layout(), rects.get(host)![1]);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scrollTop = 0;
  kept = {};
  document.body.innerHTML = `<div style="overflow-y: auto"><div class="fv-mdx-body"></div></div>`;
  scroller = document.body.firstElementChild as HTMLElement;
  host = scroller.firstElementChild as HTMLElement;
  root = createRoot(host);
  rects = new Map();
  changes = new MutationObserver(() => rects.clear());
  changes.observe(host, { subtree: true, childList: true, attributes: true, characterData: true });
  const rectOf = (el: Element): DOMRect => {
    if (el === scroller) return new DOMRect(0, 0, 800, VIEW);
    layout();
    const at = rects.get(el);
    return at ? new DOMRect(0, at[0] - scrollTop, 800, at[1] - at[0]) : new DOMRect(0, 0, 0, 0);
  };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return rectOf(this);
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList);
  // A line of a code block not coloured yet.
  Range.prototype.getBoundingClientRect = function (this: Range) {
    const pre = this.startContainer.parentElement!.closest("pre")!;
    const row = (this.startContainer.textContent ?? "").slice(0, this.startOffset).split("\n").length - 1;
    return new DOMRect(0, rectOf(pre).top + row * LINE_PX, 1, LINE_PX);
  };
  Object.defineProperties(scroller, {
    clientHeight: { get: () => VIEW },
    scrollHeight: { get: () => contentHeight() },
    scrollTop: {
      get: () => scrollTop,
      set: (v: number) => {
        const to = Math.max(0, Math.min(v, contentHeight() - VIEW));
        if (to === scrollTop) return;
        scrollTop = to;
        scroller.dispatchEvent(new Event("scroll"));
      },
    },
  });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal(
    "Worker",
    class {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      onerror = null;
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
afterEach(() => {
  act(() => root.unmount());
  changes.disconnect();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const after = (ms: number) => act(async () => void (await new Promise((done) => setTimeout(done, ms))));
const components = { pre: ({ children }: { children?: unknown }) => children, code: ({ node: _n, ...p }: { node?: unknown }) => createElement(CodeBlock, p) };

let files = 0;
/** Opens a file; the host then puts the page at `top`, as after ⌘R. */
async function open(body: string, top: number, lineOffset = 0): Promise<string> {
  const placeKey = `file-${files}`;
  // A text of its own: one read before is kept, and drawn at once.
  const text = `${body}\n\nEnd of ${placeKey}.`;
  const props = { text, lineOffset, ownTags: new Set<string>(), glossaryTerms: new Map<string, string>(), components, onHeadings: () => {}, placeKey, storage };
  await act(async () => {
    root.render(createElement(ThemeProvider, null, createElement(SectionedBody, props as never)));
  });
  await act(async () => void (scroller.scrollTop = top));
  return placeKey;
}
const byReader = (top: number) =>
  act(async () => {
    scroller.dispatchEvent(new WheelEvent("wheel", { bubbles: true }));
    scroller.scrollTop = top;
  });

const lineOf = (el: Element): number => Number(el.getAttribute("data-line") ?? el.getAttribute("data-fv-piece-line"));
/** The text blocks on the screen: line, height on it, words. */
const onScreen = () =>
  [...host.querySelectorAll(":is([data-line], [data-fv-piece-line]):not(td):not(th):not(table)")].flatMap((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= 0 && r.top < VIEW ? [{ line: lineOf(el), y: r.top, text: el.textContent ?? "" }] : [];
  });
/** Every block on the screen has the words its line has in the file. */
function readsRight(text: string): void {
  const lines = text.split(/\r?\n/);
  const seen = onScreen();
  expect(seen.length).toBeGreaterThan(5);
  for (const b of seen) expect(lines[b.line - 1]!.replace(/[^\w ]/g, "").replace(/ +/g, "")).toContain(b.text.replace(/[^\w ]/g, "").replace(/ +/g, "").slice(0, 30));
}
const swapped = async () => {
  const before = onScreen()[0]!;
  await act(async () => answer());
  expect(host.querySelector("[data-fv-read]")).not.toBeNull();
  expect(host.querySelector("[data-fv-piece]")).toBeNull();
  const same = onScreen().find((b) => b.line === before.line);
  expect(same?.text).toBe(before.text);
  expect(Math.abs(same!.y - before.y)).toBeLessThanOrEqual(1);
  // And it stays there.
  await after(120);
  expect(Math.abs(onScreen().find((b) => b.line === before.line)!.y - before.y)).toBeLessThanOrEqual(1);
};

const doc = Array.from({ length: 1250 }, (_, i) => (i % 5 ? `Words of paragraph ${i} about the old mill by the river.` : `## Part ${i / 5}`)).join("\n\n");
const placed = (line: number, top: number, more = {}) => ({ top, line, offset: 0, ...more });

beforeEach(() => void files++);

it("a file loaded again deep in it shows its text there at once, and keeps it there once read", async () => {
  kept[`file-${files}:reading-place`] = placed(1601, 25_000);
  await open(doc, 25_000);
  await after(60);
  readsRight(doc);
  expect(onScreen()[0]).toMatchObject({ line: 1601, y: 0 });
  await swapped();
  expect(onScreen()[0]).toMatchObject({ line: 1601, y: 0 });
});

it("a place past the end of the box for the rest is found too", async () => {
  // The host asks for a place lower than the guessed height of the page.
  kept[`file-${files}:reading-place`] = placed(2401, 900_000);
  await open(doc, 900_000);
  await after(60);
  expect(onScreen()[0]).toMatchObject({ line: 2401, y: 0 });
  await swapped();
});

it("a reader who scrolls down before the file is read sees text there, and it stays at the swap", async () => {
  await open(doc, 0);
  await after(30);
  for (const top of [26_000, 33_000, 33_500]) {
    await byReader(top);
    await after(350);
    readsRight(doc);
  }
  await swapped();
});

it("the message that it is loading stands where no text is yet", async () => {
  await open(doc, 0);
  expect(host.querySelector(".fv-reading-sign [role=status]")?.textContent).toMatch(/^Loading the rest of this file/);
  expect(host.querySelector(".fv-rest-wait")?.textContent).toMatch(/^Loading this part of the file/);
  await act(async () => answer());
  expect(host.querySelector(".fv-reading-sign, .fv-rest-wait")).toBeNull();
});

it("the piece is only a picture: nothing takes it for the document", async () => {
  await open(`${doc}\n\n- [ ] a task\n`, 0);
  await after(30);
  await byReader(1_000_000);
  await after(350);
  const piece = host.querySelector<HTMLElement>("[data-fv-piece]")!;
  expect(piece.querySelector("input")).not.toBeNull();
  expect(piece.hasAttribute("inert")).toBe(true);
  expect(piece.closest("[data-fv-find-skip]")).toBe(piece);
  expect(piece.querySelector("[data-line], [id], [name], [data-fv-task-line]")).toBeNull();
});

const rows = Array.from({ length: 2500 }, (_, i) => i);
const intro = "# Start\n\nSome words first.\n\n";
it.each([
  ["a long code block", `${intro}\`\`\`txt\n${rows.map((i) => (i % 9 ? `row ${i} of the code` : `# row ${i}`)).join("\n")}\n\`\`\`\n`, 5],
  ["a long table", `${intro}| Name | Count |\n|---|---|\n${rows.map((i) => `| Row ${i} | ${i} |`).join("\n")}\n`, 7],
  ["no headings", rows.map((i) => `Paragraph ${i} with some words.`).join("\n\n"), 1],
  ["CRLF line ends", doc.replace(/\n/g, "\r\n"), 1],
])("shows the right lines in a file with %s", async (_, text, first) => {
  await open(text, 0);
  await after(30);
  await byReader(host.querySelector("[data-fv-undrawn]")!.getBoundingClientRect().top + 8_000);
  await after(350);
  const piece = host.querySelector<HTMLElement>("[data-fv-piece]")!;
  const code = piece.querySelector(".fv-code-block");
  if (code) {
    expect(code.getBoundingClientRect().top).toBeLessThan(0);
    expect(code.getBoundingClientRect().bottom).toBeGreaterThan(VIEW);
    // The words of the code, from the fence's own first line on.
    const all = text.split("\n");
    const shown = code.querySelector("code")!.textContent!.split("\n");
    expect(shown.length).toBeGreaterThan(100);
    expect(text).toContain(shown.slice(0, 50).join("\n"));
    // Its line is the one before the code shown: lines of code are found from it.
    expect(all[lineOf(code)]).toBe(shown[0]);
    expect(piece.querySelector("h1")).toBeNull();
    return;
  }
  readsRight(text);
  if (first === 7) expect(piece.querySelectorAll("tbody tr").length).toBeGreaterThan(100);
  await swapped();
});

it("lines count from the end of the front matter, as in the document", async () => {
  kept[`file-${files}:reading-place`] = placed(1601, 25_000);
  await open(doc, 25_000, 6);
  await after(60);
  expect(onScreen()[0]).toMatchObject({ line: 1601, y: 0 });
  await swapped();
});

it("a place deep in one long list is found, though a piece for the top came first", async () => {
  const list = `# List\n\n${rows.map((i) => `- item ${i} of the long list by the river`).join("\n")}`;
  // The first part is the heading alone, so the rest is on the screen at once.
  kept[`file-${files}:reading-place`] = placed(3, 20_000, { offset: -45_000, at: { line: 1503, offset: 4 } });
  await open(list, 20_000);
  await after(60);
  const top = () => onScreen().find((b) => b.line === 1503);
  expect(top()).toMatchObject({ y: 4, text: "item 1500 of the long list by the river" });
  await act(async () => answer());
  expect(Math.abs(top()!.y - 4)).toBeLessThanOrEqual(1);
});

it("a place deep in one long code block is found by its line of code", async () => {
  const code = `${intro}\`\`\`txt\n${rows.map((i) => `row ${i} of the code`).join("\n")}\n\`\`\``;
  kept[`file-${files}:reading-place`] = placed(5, 15_000, { offset: -30_000, at: { line: 1506, offset: -8 } });
  await open(code, 15_000);
  await after(60);
  /** Where row 1500 (line 1506) is on the screen. */
  const row = (): number => {
    const code = host.querySelector(".fv-code-block pre")!;
    return code.getBoundingClientRect().top + code.textContent!.split("\n").indexOf("row 1500 of the code") * LINE_PX;
  };
  expect(host.querySelector("[data-fv-piece] .fv-code-block")).not.toBeNull();
  expect(row()).toBeCloseTo(-8, 0);
  await act(async () => answer());
  expect(host.querySelector("[data-fv-piece]")).toBeNull();
  expect(row()).toBeCloseTo(-8, 0);
});

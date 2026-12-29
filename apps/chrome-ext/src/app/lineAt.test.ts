// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { rawViewLineAt, renderedLineAt } from "./lineAt";

/** A box of blocks, `step` high each, every one with `inner` marked parts in it. Counts who is measured. */
function page(blocks: number, inner: number, step: number): { box: HTMLElement; measured: Set<Element> } {
  const box = document.createElement("div");
  const measured = new Set<Element>();
  const place = (el: HTMLElement, top: number, height: number): void => {
    el.getBoundingClientRect = () => (measured.add(el), new DOMRect(0, top, 100, height));
  };
  for (let i = 0; i < blocks; i++) {
    const block = box.appendChild(document.createElement("div"));
    // Every other block has no mark of its own, as a list or a table has none.
    if (i % 2 === 0) {
      block.dataset.line = String(i * inner + 1);
      block.dataset.lineEnd = String((i + 1) * inner);
    }
    place(block, i * step, step - 10);
    for (let k = 0; k < inner; k++) {
      const part = block.appendChild(document.createElement("p"));
      part.dataset.line = String(i * inner + k + 1);
      place(part, i * step + (k * (step - 10)) / inner, (step - 10) / inner);
    }
  }
  return { box, measured };
}

describe("the line of a rendered page at a height", () => {
  it("is the deepest block there, or the next one between blocks", () => {
    const { box } = page(20, 5, 110);
    expect(renderedLineAt(box, 5 * 110 + 45, "down")).toBe(28);
    expect(renderedLineAt(box, 5 * 110 + 105, "down")).toBe(31);
    expect(renderedLineAt(box, 5 * 110 + 105, "up")).toBe(30);
    expect(renderedLineAt(box, -5, "down")).toBe(1);
    expect(renderedLineAt(box, 1e6, "up")).toBe(100);
  });

  it("does not look inside blocks that are somewhere else", () => {
    const { box, measured } = page(200, 20, 110);
    renderedLineAt(box, -5, "down");
    expect(measured.size).toBe(200);
    measured.clear();
    renderedLineAt(box, 45, "down");
    expect(measured.size).toBe(220);
  });
});

describe("the line of a big file's raw view at a height", () => {
  it("measures a few parts, not all", () => {
    const box = document.createElement("div");
    const raw = box.appendChild(document.createElement("div"));
    raw.setAttribute("data-fv-raw", "");
    let measured = 0;
    for (let i = 0; i < 1_000; i++) {
      // One long line each: a part's line is its first one.
      const part = raw.appendChild(document.createElement("div"));
      part.setAttribute("data-fv-raw-part", String(i + 1));
      part.appendChild(document.createElement("span"));
      part.getBoundingClientRect = () => (measured++, new DOMRect(0, i * 20, 100, 20));
    }
    expect(rawViewLineAt(box, 500 * 20 + 5)).toBe(501);
    expect(rawViewLineAt(box, 1e9)).toBe(1_000);
    expect(measured).toBeLessThan(30);
  });
});

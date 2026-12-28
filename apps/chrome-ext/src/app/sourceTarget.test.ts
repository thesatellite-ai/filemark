// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DRAW_TO_EVENT, drawTo, type DrawRequest, READ_ATTR, SECTIONS_ATTR } from "@filemark/core";
import { findSourceElement, headingLine } from "./sourceTarget";

const text = ["---", "title: Doc", "# a comment", "---", "# Title", "", "```sh", "# Not a heading", "```", "", "## Setup steps ##", "Text."].join("\n");

describe("a heading's line in the source", () => {
  it("finds it by its link name, outside frontmatter and code", () => {
    expect(headingLine(text, "title")).toBe(5);
    expect(headingLine(text, "setup-steps")).toBe(11);
    expect(headingLine(text, "not-a-heading")).toBeNull();
    expect(headingLine(text, "a-comment")).toBeNull();
  });

  it("in the raw view, the heading is its line", () => {
    const root = document.createElement("div");
    root.innerHTML = `<div data-fv-raw>${text.split("\n").map((l) => `<span class="line">${l}</span>`).join("")}</div>`;
    expect(findSourceElement(root, { heading: "Setup steps" }, text)?.textContent).toBe("## Setup steps ##");
    expect(findSourceElement(root, { heading: "Nope" }, text)).toBeNull();
  });
});

// A long document drawn by section, before its read is done: only its first
// part is in the page. A stand-in for SectionedBody answers DRAW_TO_EVENT the
// way it does: ready for a target in the first part, not ready past it.
function readingBody(firstPartLines: number, read = false): HTMLElement {
  const root = document.createElement("div");
  const body = document.createElement("div");
  body.setAttribute(SECTIONS_ATTR, "");
  if (read) body.setAttribute(READ_ATTR, "");
  for (let line = 1; line <= firstPartLines; line += 2) {
    const p = document.createElement("p");
    p.dataset.line = String(line);
    p.dataset.lineEnd = String(line + 1);
    p.textContent = `Lines ${line}-${line + 1}`;
    body.append(p);
  }
  body.addEventListener(DRAW_TO_EVENT, (e) => {
    const request = (e as CustomEvent<DrawRequest>).detail;
    const t = request.target;
    if (read) return;
    if ("line" in t && t.line > firstPartLines) request.ready = false;
    if ("id" in t && !body.querySelector(`#${t.id}`)) request.ready = false;
  });
  root.append(body);
  return root;
}

describe("a jump into a long document that is still being read", () => {
  const big = ["# Title", ...Array.from({ length: 60_000 }, (_, i) => (i === 50_000 ? "## Far away" : `Line ${i + 2}.`))].join("\n");

  it("drawTo says whether the target is in the page", () => {
    expect(drawTo(readingBody(40), { line: 10 })).toBe(true);
    expect(drawTo(readingBody(40), { line: 50_000 })).toBe(false);
    expect(drawTo(readingBody(40, true), { line: 50_000 })).toBe(true);
    expect(drawTo(document.createElement("div"), { line: 50_000 })).toBe(true);
  });

  it("a line in the first part is found at once", () => {
    expect(findSourceElement(readingBody(40), { line: 21 }, big)?.dataset.line).toBe("21");
  });

  it("a line past the first part is not there yet, never the first part's last block", () => {
    // The last block was taken before: the host scrolled to it and said the
    // reader had moved, which dropped the body's own jump once read.
    expect(findSourceElement(readingBody(40), { line: 50_000 }, big)).toBeNull();
  });

  it("a heading past the first part is not there yet", () => {
    expect(findSourceElement(readingBody(40), { heading: "Far away" }, big)).toBeNull();
  });
});

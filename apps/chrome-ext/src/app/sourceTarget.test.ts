// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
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

import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_THEME, ThemeProvider } from "@filemark/core";
import { MDXViewer } from "./MDXViewer";
import { GithubMarkdown } from "./GithubMarkdown";

const file = { id: "f", name: "a.md", ext: "md", path: "a.md" };

/** The document as the normal viewer renders it, with every plugin on. */
const render = (content: string) => {
  const viewer = createElement(MDXViewer, { content, file });
  return renderToStaticMarkup(createElement(ThemeProvider, { value: DEFAULT_THEME, onChange: () => {}, children: viewer }));
};
const count = (html: string, part: string) => html.split(part).length - 1;

describe("alerts", () => {
  it.each([
    ["NOTE", "note", "Note"],
    ["TIP", "tip", "Tip"],
    ["IMPORTANT", "info", "Important"],
    ["WARNING", "warning", "Warning"],
    ["CAUTION", "danger", "Caution"],
    ["note", "note", "Note"],
    ["Warning", "warning", "Warning"],
  ])("[!%s] is a callout", (marker, cls, title) => {
    const html = render(`> [!${marker}]\n> Read this.`);
    expect(html).toContain(`fv-callout-${cls}`);
    expect(html).toContain(`<div class="fv-callout-title">${title}</div>`);
    expect(html).toContain("Read this.");
    expect(html).not.toContain("[!");
    expect(html).not.toContain("<blockquote");
    expect(html).not.toContain("<br"); // the marker's line leaves no gap
  });

  it("keeps lists, code, formatting and nested quotes", () => {
    const html = render(
      "> [!TIP]\n> **Bold** start\n> second line\n>\n> - one\n> - two\n>\n> ```\n> let a = 1\n> ```\n>\n> > quoted\n",
    );
    expect(html).toContain("<strong>Bold</strong>");
    expect(count(html, "<br")).toBe(1); // remark-breaks still applies to the text
    expect(count(html, "<li ")).toBe(2);
    expect(html).toContain("let a = 1");
    expect(count(html, "<blockquote")).toBe(1);
  });

  it("takes text after a blank line or a hard break", () => {
    expect(render("> [!NOTE]\n>\n> Later.")).toMatch(/fv-callout-body">\s*<p[^>]*>Later\.<\/p>/);
    expect(render("> [!NOTE]  \n> Hard.")).toMatch(/fv-callout-body">\s*<p[^>]*>Hard\.<\/p>/);
  });

  it("works inside lists and other alerts", () => {
    expect(render("- item\n\n  > [!NOTE]\n  > In a list.")).toContain("fv-callout-note");
    const html = render("> [!NOTE]\n> Outer\n>\n> > [!CAUTION]\n> > Inner");
    expect(html).toContain("fv-callout-note");
    expect(html).toContain("fv-callout-danger");
  });

  it.each([
    ["an unknown type", "> [!HINT]\n> Text"],
    ["text on the marker's line", "> [!NOTE] Text"],
    ["formatting on the marker's line", "> [!NOTE] **Text**"],
    ["a marker that is not first", "> Text\n> [!NOTE]"],
    ["an escaped marker", "> \\[!NOTE]\n> Text"],
    ["a marker with nothing after it", "> [!NOTE]"],
  ])("leaves %s as a quote", (_name, source) => {
    const html = render(source);
    expect(html).toContain("<blockquote");
    expect(html).not.toContain("fv-callout");
    expect(html).toContain("[!");
  });

  it("does not touch the GitHub view", () => {
    const html = renderToStaticMarkup(createElement(GithubMarkdown, { content: "> [!NOTE]\n> Text", file }));
    expect(html).not.toContain("fv-callout");
  });
});

describe("task states", () => {
  it.each([
    ["/", "wip", "In progress"],
    ["-", "cancelled", "Cancelled"],
    ["!", "blocked", "Blocked"],
    ["?", "question", "Question"],
  ])("[%s] is a checkbox", (mark, state, label) => {
    const html = render(`- [${mark}] Write **docs** !p0`);
    expect(count(html, "<input")).toBe(1);
    expect(html).toContain(`data-fv-state="${state}"`);
    expect(html).toContain(`aria-label="${label}"`);
    expect(html).toContain("task-list-item");
    expect(html).toContain("<strong>docs</strong>");
    expect(html).toContain("P0");
    expect(html).not.toContain(`[${mark}]`);
  });

  it("keeps the plain states as they are", () => {
    const html = render("- [ ] a\n- [x] b\n- [X] c");
    expect(count(html, "<input")).toBe(3);
    expect(count(html, 'checked=""')).toBe(2);
    expect(html).not.toContain("data-fv-state");
  });

  it("works in nested, ordered and loose lists, and after a line break", () => {
    expect(count(render("- [ ] a\n  - [/] b\n    - [-] c"), "<input")).toBe(3);
    const ordered = render("1. [/] a\n2. [x] b\n3. [!] c");
    expect(ordered).toMatch(/<ol[^>]*>\s*<li[^>]*task-list-item/);
    expect(count(ordered, "<input")).toBe(3);
    expect(count(render("- [/] a\n\n- [?] b\n\n  More about b."), "<input")).toBe(2);
    expect(render("- [/] first\n  second")).toMatch(/first<br\/>\s*second/);
  });

  it("keeps the bullets of plain items when the list has no GFM task", () => {
    expect(render("- [/] Task\n- `[/]` in code\n- plain")).not.toContain("contains-task-list");
    expect(render("- [ ] Task\n- [/] Task\n- plain")).toContain("contains-task-list"); // as before
  });

  it.each([
    ["inline code", "- `[/]` text"],
    ["a code block", "```\n- [/] text\n```"],
    ["a link", "- [/](https://example.com) text"],
    ["the middle of a line", "- see [/] text"],
    ["an escaped marker", "- \\[/] text"],
    ["no space after it", "- [/]text"],
    ["no text after it", "- [/]"],
    ["a paragraph", "[/] text"],
    ["an unknown state", "- [>] text"],
    ["a later paragraph of the item", "- text\n\n  [/] more"],
  ])("leaves %s alone", (_name, source) => {
    expect(render(source)).not.toContain("<input");
  });
});

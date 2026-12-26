import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_THEME, ThemeProvider, type FileLinks } from "@filemark/core";
import { MDXViewer } from "./MDXViewer";
import { extractLinks, hasHeading, headingIds } from "./fileLinks";

const file = { id: "f", name: "a.md", ext: "md", path: "a.md" };
const fileLinks: FileLinks = { wikilinkHref: (target) => `wikilink:${encodeURIComponent(target)}` };

const render = (content: string, links?: FileLinks) => {
  const viewer = createElement(MDXViewer, { content, file, ...(links && { fileLinks: links }) });
  return renderToStaticMarkup(createElement(ThemeProvider, { value: DEFAULT_THEME, onChange: () => {}, children: viewer }));
};

describe("wikilinks", () => {
  it("stay text without a host that follows links", () => {
    const doc = "See [[Guide]] and [x](file:///tmp/a.md) and [y](guide.md:12).";
    const html = render(doc);
    expect(html).toContain("[[Guide]]");
    expect(html).not.toContain("wikilink:");
    expect(html).not.toContain("file:///");
    expect(html).toBe(render(doc, undefined));
  });

  it("become links with the host's href, label and heading", () => {
    const html = render("See [[Guide]], [[docs/Guide#Setup]] and [[Guide|the guide]].", fileLinks);
    expect(html).toContain('<a data-wikilink="Guide" href="wikilink:Guide">Guide</a>');
    expect(html).toContain('<a data-wikilink="docs/Guide#Setup" href="wikilink:docs%2FGuide%23Setup">docs/Guide#Setup</a>');
    expect(html).toContain('<a data-wikilink="Guide" href="wikilink:Guide">the guide</a>');
  });

  it("work in table cells, where | is written \\|", () => {
    const html = render("| a | b |\n|---|---|\n| [[Guide\\|text]] | x |", fileLinks);
    expect(html).toContain('<a data-wikilink="Guide" href="wikilink:Guide">text</a>');
  });

  it("are never made in code", () => {
    const html = render("`[[Guide]]`\n\n```\n[[Guide]]\n```", fileLinks);
    expect(html).not.toContain("data-wikilink");
    expect(html).toContain("[[Guide]]");
  });

  it("keep file:// and line links the default rules would drop", () => {
    const html = render("[a](file:///tmp/a.md) [b](guide.md:12) [c](javascript:alert(1))", fileLinks);
    expect(html).toContain('href="file:///tmp/a.md"');
    expect(html).toContain('href="guide.md:12"');
    expect(html).not.toContain("javascript:");
  });
});

describe("extractLinks", () => {
  it("finds every kind of link with its line, and skips code, images and frontmatter", () => {
    const doc = [
      "---",
      "see: [[NotThis]]",
      "---",
      "Read [the guide](docs/guide.md#setup) and [[Guide|text]].",
      "![image](pic.png) `[[Code]]` [[Table\\|cell]]",
      "```md",
      "[[Fenced]] [x](fenced.md)",
      "```",
      "[ref]: ../other.md",
      '<a href="~/notes/a.md">a</a> [b](<with space.md> "title")',
    ].join("\n");
    expect(extractLinks(doc)).toEqual([
      { kind: "wiki", target: "Guide", label: "text", line: 4 },
      { kind: "url", href: "docs/guide.md#setup", label: "the guide", line: 4 },
      { kind: "wiki", target: "Table", label: "cell", line: 5 },
      { kind: "url", href: "../other.md", label: "", line: 9 },
      { kind: "url", href: "with space.md", label: "b", line: 10 },
      { kind: "url", href: "~/notes/a.md", label: "", line: 10 },
    ]);
  });
});

describe("heading ids", () => {
  const doc = [
    "---",
    "title: Not a heading",
    "---",
    "# Getting Started",
    "## Setup",
    "## Setup",
    "## `npm install` & *more* stuff!",
    "### Ünïcode — Überblick 2.0",
    "## A [link](x.md) and [[Guide|wiki]] ##",
    "Setext heading",
    "--------------",
    "## snake_case and __bold__",
    "## Emoji :tada: party",
    '<h2>Raw <em>html</em></h2>',
    '<a id="custom-anchor"></a>',
    "```",
    "# not a heading",
    "```",
  ].join("\n");

  it("has every id the viewer gives a heading", () => {
    const html = render(doc, fileLinks);
    const drawn = [...html.matchAll(/<h[1-6][^>]*\sid="([^"]+)"/g)].map((m) => m[1]!);
    expect(drawn.length).toBeGreaterThanOrEqual(10);
    const ids = headingIds(doc);
    for (const id of drawn) expect(ids, id).toContain(id);
  });

  it("finds headings by id, text or slug, and only those", () => {
    const ids = headingIds(doc);
    for (const h of ["setup", "setup-1", "Setup", "Getting Started", "getting-started", "custom-anchor", "raw-html"]) expect(hasHeading(ids, h), h).toBe(true);
    for (const h of ["setup-2", "not-a-heading", "nothing", "title"]) expect(hasHeading(ids, h), h).toBe(false);
  });
});

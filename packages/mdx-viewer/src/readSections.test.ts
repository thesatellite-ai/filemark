/**
 * A long document is read whole in the reading worker and drawn in sections.
 * These tests prove the sections add up to the document:
 *
 * - the sections, joined again, are exactly the tree of the whole document
 *   (so references, footnotes, heading ids and lines are those of the file);
 * - each section drawn on its own, one after another, gives the same page as
 *   the whole document drawn at once by react-markdown (today's path).
 *
 * Checked on every Markdown file in the repo, on many made-up documents with
 * every kind of block, and with small sections so that cuts land everywhere.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import type { Element, RootContent } from "hast";
import { describe, expect, it } from "vitest";
import type { FileLinks } from "@filemark/core";
import { markdownPlugins } from "./pipeline";
import { LIST_CONT, LIST_CUT, readSections } from "./readSections";
import { toElements } from "./sectionElements";
import { urlTransformFor } from "./urlTransform";

const ownTags = new Set(["Callout", "Tabs", "Tab", "Details", "Chart"]);
const glossary = new Map([["Cedar", "A made-up tree"]]);
const fileLinks = { wikilinkHref: (t: string) => `#wiki/${encodeURIComponent(t)}` } as unknown as FileLinks;

/** The split lists joined again; the tree as it was before the split. */
function joinSections(groups: RootContent[][]): RootContent[] {
  const out: RootContent[] = [];
  for (const n of groups.flat()) {
    const el = n as Element;
    if (n.type === "element" && el.properties[LIST_CONT]) {
      const prev = out[out.length - 1] as Element;
      prev.children.push(...el.children);
      prev.position = { start: prev.position!.start, end: el.position!.end };
      continue;
    }
    if (n.type === "element" && el.properties[LIST_CUT]) {
      const { [LIST_CUT]: _, ...properties } = el.properties;
      out.push({ ...el, properties, children: [...el.children] });
      continue;
    }
    out.push(n);
  }
  return out;
}

function check(text: string, sectionChars: number, name: string): number {
  const q = { text, lineOffset: 0, ownTags: [...ownTags], glossary: [...glossary], wikilinks: true };
  const { groups, tree, sections } = readSections(q, sectionChars);
  const whole = structuredClone(tree.children);

  // 1. The sections joined are the whole tree, positions and all.
  expect(joinSections(structuredClone(groups)), name).toEqual(whole);
  // The section plan covers the text, in order, with no gap.
  expect(sections[0]?.from ?? 0, name).toBe(0);
  for (let i = 1; i < sections.length; i++) expect(sections[i]!.from, name).toBe(sections[i - 1]!.to);
  if (sections.length) expect(sections[sections.length - 1]!.to, name).toBe(text.length);

  // 2. Drawn one by one, the sections make the page today's path makes.
  // React's server render puts preload links for pictures first; the page
  // itself has none.
  const noPreload = (html: string) => html.replace(/<link rel="preload" as="image"[^>]*\/>/g, "");
  const today = noPreload(renderToStaticMarkup(
    createElement(ReactMarkdown, {
      ...markdownPlugins({ fileLinks, ownTags, lineOffset: 0, glossaryTerms: glossary }),
      urlTransform: urlTransformFor(fileLinks),
      children: text,
    }),
  ));
  const drawn = groups
    .map((g) => noPreload(renderToStaticMarkup(createElement("div", null, toElements(g, {}, fileLinks)))).slice(5, -6))
    .join("")
    // Where a list goes on in the next section: one list again.
    .replace(/<\/(ul|ol)><(?:ul|ol)[^>]*? data-fv-list-cont="true"[^>]*>/g, "")
    .replace(/ data-fv-list-cut="true"/g, "");
  expect(drawn, name).toBe(today);
  return groups.length;
}

// ---------------------------------------------------------------------------
// Every Markdown file in the repo.

const ROOT = new URL("../../../", import.meta.url).pathname;
function markdownFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".") || name === "dist") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) markdownFiles(path, out);
    else if (/\.(md|mdx|markdown)$/i.test(name)) out.push(path);
  }
  return out;
}

describe("sections add up to the whole document", () => {
  const files = markdownFiles(ROOT);

  it("finds the repo's Markdown files", () => {
    expect(files.length).toBeGreaterThan(30);
  });

  it("every repo file, cut small and cut at the real size", () => {
    let split = 0;
    for (const f of files) {
      const text = readFileSync(f, "utf8");
      for (const size of [200, 2_000, 30_000]) split += check(text, size, `${f.slice(ROOT.length)} @${size}`) > 1 ? 1 : 0;
    }
    // The small sizes really cut the files.
    expect(split).toBeGreaterThan(files.length);
  }, 300_000);

  // -------------------------------------------------------------------------
  // Made-up documents with every kind of block.

  function rng(seed: number) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function madeUp(seed: number): string {
    const r = rng(seed);
    const pick = <T,>(a: T[]): T => a[Math.floor(r() * a.length)]!;
    const n = (k: number) => 1 + Math.floor(r() * k);
    const words = () => Array.from({ length: n(12) }, () => pick(["Alice", "Bob", "Cedar", "oak", "**bold**", "`code`", "*soft*", "[ref][r1]", "[^n1]", "[[Cedar notes]]", "https://example.com", ":smile:", "<b>x</b>", "Cedar", "$x$", "~~gone~~", "a > b", "&amp;", "[late][r9]"])).join(" ");
    const item = (ordered: boolean, i: number, loose: boolean, task: boolean): string => {
      const mark = ordered ? `${i}.` : pick(["-", "*", "+"]);
      const box = task ? pick(["[ ] ", "[x] ", "[/] ", "[-] "]) : "";
      let s = `${mark} ${box}${words()}\n`;
      if (r() < 0.2) s += `   ${words()}\n`;
      if (r() < 0.15) s += `\n   - inner ${words()}\n   - inner two\n`;
      if (r() < 0.1) s += "\n   ```js\n   const a = 1;\n   ```\n";
      return s + (loose ? "\n" : "");
    };
    const blocks: (() => string)[] = [
      () => `${"#".repeat(n(6))} ${pick(["Intro", "Notes", "Cedar", "Plan", "Intro"])} ${r() < 0.5 ? "" : words()}\n`,
      () => `${words()}\n${r() < 0.5 ? words() + "\n" : ""}`,
      () => {
        const ordered = r() < 0.5;
        const loose = r() < 0.3;
        const task = r() < 0.4;
        const start = ordered && r() < 0.3 ? n(9) : 1;
        return Array.from({ length: n(r() < 0.2 ? 80 : 8) }, (_, i) => item(ordered, start + i, loose, task)).join("");
      },
      () => `${pick(["```", "~~~", "````"])}${pick(["", "js", "ts title=\"a.ts\"", "mermaid", "python {1,3}"])}\n# not a heading\n\n- not a list\n[r1]: https://not.a.ref\n${pick(["```", "~~~", "````"]).slice(0, 3)}\n${r() < 0.2 ? "" : ""}`,
      () => "| a | b |\n|---|:-:|\n" + Array.from({ length: n(6) }, () => `| ${words()} | ${n(99)} |`).join("\n") + "\n",
      () => `> ${words()}\n> ${pick(["", "[!NOTE]", "- in a quote"])}\n> ${words()}\n`,
      () => `<div class="box">\n\n${words()}\n\n</div>\n`,
      () => `<details>\n<summary>More</summary>\n\n${words()}\n\n# inside\n\n</details>\n`,
      () => `<!-- a comment\n\n# not a heading\n-->\n`,
      () => `<Callout type="info" title="a > b">\n\n${words()}\n\n- in a callout\n\n</Callout>\n`,
      () => `<Tabs>\n<Tab label="One">\n\n${words()}\n\n</Tab>\n</Tabs>\n`,
      () => `$$\nx = ${n(9)}\n\n\\frac{a}{b}\n$$\n`,
      () => `[r${n(9)}]: https://example.com/${n(99)} "Title"\n`,
      () => `[^n${n(3)}]: ${words()}\n`,
      () => "---\n",
      () => "    indented code\n    # still code\n",
      () => `${words()}\n===\n`,
      () => `Term with <Chart title="x>y">\n`,
    ];
    const parts: string[] = [];
    const count = n(60);
    for (let i = 0; i < count; i++) parts.push(pick(blocks)());
    return parts.join(r() < 0.8 ? "\n" : "");
  }

  it("2000 made-up documents, cut at many sizes", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const text = madeUp(seed);
      check(text, 50 + (seed % 7) * 150, `seed ${seed}`);
    }
  }, 600_000);

  it("a huge list is split between its items, numbers kept", () => {
    const text = Array.from({ length: 400 }, (_, i) => `${i + 3}. item ${i + 3} about Cedar`).join("\n") + "\n";
    const { groups } = readSections({ text, lineOffset: 0, ownTags: [], glossary: [], wikilinks: false }, 500);
    expect(groups.length).toBeGreaterThan(5);
    const lists = groups.flat().filter((n): n is Element => n.type === "element" && n.tagName === "ol");
    expect(lists.length).toBe(groups.length);
    expect(lists[0]!.properties.start).toBe(3);
    // Each later part starts at its first item's number.
    let number = 3;
    for (const l of lists) {
      if (l !== lists[0]) expect(l.properties.start).toBe(number);
      number += l.children.filter((c) => c.type === "element").length;
    }
    expect(number).toBe(403);
    check(text, 500, "huge list");
  });

  it("a reference, a footnote and a repeated heading far apart stay right", () => {
    const filler = Array.from({ length: 300 }, (_, i) => `Paragraph ${i} about Bob and Cedar.\n`).join("\n");
    const text = `# Intro\n\nSee [the site][far] and a note[^far].\n\n${filler}\n# Intro\n\n[far]: https://example.com/far\n\n[^far]: The far note.\n`;
    const { groups } = readSections({ text, lineOffset: 0, ownTags: [], glossary: [], wikilinks: false }, 1_000);
    expect(groups.length).toBeGreaterThan(5);
    const html = renderToStaticMarkup(createElement("div", null, groups.map((g, i) => createElement("div", { key: i }, toElements(g, {}, undefined)))));
    expect(html).toContain('href="https://example.com/far"');
    expect(html).toContain('id="intro-1"');
    expect(html).toContain("The far note.");
    check(text, 1_000, "far apart");
  });
});

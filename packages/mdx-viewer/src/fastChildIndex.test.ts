/**
 * Long documents are read in time that grows with their size, not faster:
 * the fast child index (fastChildIndex.ts) and rehype-raw given the file
 * without its text (rehypeRawWhenNeeded.ts). These tests prove both change
 * nothing in what is read.
 */
import type { Root } from "hast";
import rehypeRaw from "rehype-raw";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified, type PluggableList } from "unified";
import { describe, expect, it } from "vitest";
import { rehypeFastChildIndex, remarkFastChildIndex } from "./fastChildIndex";
import { markdownPlugins } from "./pipeline";
import rehypeRawWhenNeeded from "./rehypeRawWhenNeeded";

/** Many blocks at the top, a long list, repeated headings, HTML, web links,
 *  emoji, footnotes and references defined at the end. */
function longDoc(): string {
  const parts: string[] = ["# Cedar notes", ""];
  for (let i = 0; i < 400; i++) {
    parts.push("## Notes", "", `Alice wrote www.example.com/${i} :smile: and a note[^n${i % 3}] [ref][r].`, "");
    if (i % 50 === 0) parts.push(`<div class="box">Bob <b>${i}</b></div>`, "");
  }
  for (let i = 0; i < 300; i++) parts.push(`- item ${i} with **Bob**`);
  parts.push("", "[^n0]: Zero.", "[^n1]: One.", "[^n2]: Two.", "", "[r]: https://example.com/far", "");
  return parts.join("\n");
}

function read(text: string, fast: boolean): Root {
  const { remarkPlugins, rehypePlugins } = markdownPlugins({ ownTags: new Set(["Callout"]), lineOffset: 0, glossaryTerms: new Map() });
  const off = (list: PluggableList): PluggableList =>
    list
      .filter((p) => p !== remarkFastChildIndex && p !== rehypeFastChildIndex)
      .map((p) => (p === rehypeRawWhenNeeded ? rehypeRaw : p));
  const processor = unified()
    .use(remarkParse)
    .use(fast ? remarkPlugins : off(remarkPlugins))
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(fast ? rehypePlugins : off(rehypePlugins));
  return processor.runSync(processor.parse(text), text) as Root;
}

describe("fast reading of long documents", () => {
  it("reads the same tree, places included, as the plain plugins", () => {
    const text = longDoc();
    const fast = read(text, true);
    const plain = read(text, false);
    // The place of the whole document is the one thing left out (unused).
    expect(JSON.stringify(fast.children)).toBe(JSON.stringify(plain.children));
    expect(fast.children.length).toBeGreaterThan(256);
  });

  it("answers indexOf right after the list changes", () => {
    const tree = { type: "root", children: Array.from({ length: 300 }, (_, i) => ({ type: "text", value: String(i) })) };
    remarkFastChildIndex.call({ data: () => ({}) } as never)(tree as never);
    const list = tree.children;
    expect(Object.prototype.hasOwnProperty.call(list, "indexOf")).toBe(true);
    expect(Object.keys(list)).not.toContain("indexOf");
    const a = list[10]!;
    const b = list[200]!;
    expect(list.indexOf(a)).toBe(10);
    list.splice(5, 3);
    expect(list.indexOf(a)).toBe(7);
    expect(list.indexOf(b)).toBe(197);
    list.unshift({ type: "text", value: "new" });
    expect(list.indexOf(b)).toBe(198);
    expect(list.indexOf({ type: "text", value: "10" })).toBe(-1);
    expect(list.indexOf(a, 50)).toBe(-1);
    expect(structuredClone(list)).toEqual(JSON.parse(JSON.stringify(list)));
  });
});

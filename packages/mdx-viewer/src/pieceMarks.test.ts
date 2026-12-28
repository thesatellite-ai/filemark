import type { Element, Root, RootContent } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { describe, expect, it } from "vitest";
import { indexLines, pieceAt } from "./pieceAt";
import { PIECE_LINE_ATTR, PIECE_LINE_END_ATTR, piecePlugins } from "./pieceMarks";
import { markdownPlugins } from "./pipeline";
import { readSections } from "./readSections";

const own = new Set(["callout", "adr"]);
const lineOffset = 7;
const doc = [
  ...Array.from({ length: 300 }, (_, i) => `## Head ${i}\n\nSome words ${i}.\n`),
  "- [ ] a task",
  "- [x] another",
  "",
  '<Callout title="x">',
  "",
  "Inside.",
  "",
  "</Callout>",
  "",
  '<a id="here" name="here"></a>',
  "",
  "```js",
  "let a = 1;",
  "```",
  "",
  "| a | b |",
  "|---|---|",
  "| 1 | 2 |",
  "",
  '<Adr id="ADR-1"></Adr>',
  "",
  "> quote[^1]",
  "",
  "[^1]: note",
].join("\n");

function elements(n: Root | RootContent, out: Element[] = []): Element[] {
  if (n.type === "element") out.push(n);
  if ("children" in n) n.children.forEach((c) => elements(c as RootContent, out));
  return out;
}

/** A piece read as the page reads it. */
function readPiece(line: number): Element[] {
  const piece = pieceAt(indexLines(doc), line);
  const { remarkPlugins, rehypePlugins } = piecePlugins(markdownPlugins({ ownTags: own, lineOffset, glossaryTerms: new Map() }), piece, own);
  const p = unified().use(remarkParse).use(remarkPlugins).use(remarkRehype, { allowDangerousHtml: true }).use(rehypePlugins);
  return elements(p.runSync(p.parse(piece.text), piece.text) as Root);
}

describe("a piece of a document", () => {
  const last = doc.split("\n").length - 1;
  const els = readPiece(last - 8);

  it("has no mark that a lookup could take for the document", () => {
    for (const e of els) {
      for (const k of ["data-line", "dataLine", "data-line-end", "dataLineEnd"]) expect(e.properties?.[k]).toBeUndefined();
      if (!own.has(e.tagName)) for (const k of ["id", "name"]) expect(e.properties?.[k]).toBeUndefined();
    }
    // Shown by the component, not put on the page.
    expect(els.find((e) => e.tagName === "adr")?.properties.id).toBe("ADR-1");
  });

  it("has the lines and places of the whole document under names of its own", () => {
    const whole = readSections({ text: doc, lineOffset, ownTags: [...own], glossary: [], wikilinks: false });
    const lineOf = (e: Element, a: string, b: string): string => `${e.tagName}:${e.properties[a] ?? e.properties[b]}`;
    const real = new Set(elements(whole.tree).map((e) => `${lineOf(e, "data-line", "dataLine")}-${e.properties["data-line-end"] ?? e.properties.dataLineEnd}@${e.position?.start.line}`));
    const marked = els.filter((e) => e.properties?.[PIECE_LINE_ATTR]);
    expect(marked.length).toBeGreaterThan(50);
    for (const e of marked) expect(real).toContain(`${lineOf(e, PIECE_LINE_ATTR, "")}-${e.properties[PIECE_LINE_END_ATTR]}@${e.position?.start.line}`);
  });
});

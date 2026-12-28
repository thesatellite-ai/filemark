import { describe, expect, it } from "vitest";
import { indexLines, lineAtChar, lineInDocument, pieceAt, PIECE_AFTER, PIECE_BEFORE, PIECE_MAX } from "./pieceAt";

const words = "The brook runs past the mill and the old bridge.";
const lines = (n: number, of: (i: number) => string): string[] => Array.from({ length: n }, (_, i) => of(i));
/** Every line of the piece is the line of the document it says it is. */
function checkLines(doc: string, p: ReturnType<typeof pieceAt>): void {
  const all = doc.split("\n");
  /** The opening line of a long code block stands just before the code shown. */
  const opening = p.head.length === 1;
  p.text.split("\n").forEach((l, i) => {
    if ((opening && i === 0) || l === "" || i === p.text.split("\n").length - 1) return;
    const real = all[lineInDocument(p, i + 1) - 1]!;
    expect(real.replace(/\r$/, "").endsWith(l.replace(/\r$/, ""))).toBe(true);
  });
}
const pieceOf = (doc: string, line: number, from = 0) => {
  const p = pieceAt(indexLines(doc), line, from);
  checkLines(doc, p);
  expect(p.text.length).toBeLessThanOrEqual(PIECE_MAX + 1000);
  return p;
};

describe("indexLines", () => {
  it("finds lines and fences", () => {
    const ix = indexLines("a\n```js\nx\n```\nb\n~~~\n```\n~~~\nc `` d\n````\n```\nend");
    expect(ix.starts.length).toBe(12);
    expect(ix.fences).toEqual([[1, 3], [5, 7], [9, 11]]);
  });
  it("closes a fence that ends in CRLF, and not one with words after it", () => {
    expect(indexLines("```\r\nx\r\n```\r\ny").fences).toEqual([[0, 2]]);
    expect(indexLines("```\nx\n``` js\n```\ny").fences).toEqual([[0, 3]]);
  });
  it("gives the line of a character", () => {
    const ix = indexLines("ab\ncd\n\nef");
    expect([0, 2, 3, 6, 7, 99].map((c) => lineAtChar(ix, c))).toEqual([0, 0, 1, 2, 3, 3]);
  });
});

describe("pieceAt", () => {
  const parts = lines(3000, (i) => (i % 6 === 0 ? `## Part ${i / 6}` : i % 2 ? "" : `${words} ${i}`));
  it("starts at a heading some way above the line and ends after a block", () => {
    const p = pieceOf(parts.join("\n"), 1502);
    expect(p.text).toMatch(/^## Part /);
    expect(p.from).toBeLessThan(1490);
    expect(p.to).toBeGreaterThan(1600);
    expect(p.text.length).toBeLessThanOrEqual(PIECE_BEFORE + PIECE_AFTER + 200);
    expect(p.head).toEqual([]);
  });
  it("works the same with CRLF", () => {
    const p = pieceOf(parts.join("\r\n"), 1502);
    expect(p.text).toMatch(/^## Part \d+\r\n/);
  });
  it("starts at a block when there is no heading", () => {
    const doc = lines(3000, (i) => (i % 2 ? "" : `${words} ${i}`));
    const p = pieceOf(doc.join("\n"), 1500);
    expect(p.text.startsWith(words)).toBe(true);
    expect(p.from).toBeLessThan(1500);
  });
  it("puts the opening line of a long code block in front", () => {
    const doc = ["# T", "", "```js title", ...lines(5000, (i) => (i % 50 ? `const a${i} = ${i};` : "# not a heading")), "```", "", "end"];
    const p = pieceOf(doc.join("\n"), 2500);
    expect(p.head).toEqual([2]);
    expect(p.text.startsWith("```js title\n")).toBe(true);
    expect(lineInDocument(p, 1)).toBe(p.from);
    expect(lineInDocument(p, 2)).toBe(p.from + 1);
  });
  it("shows the end of a long block above a short last line", () => {
    const code = pieceOf(["# T", "", "```js", ...lines(3000, (i) => `const a${i} = ${i};`), "```", "", "end"].join("\n"), 3005);
    expect(code.head).toEqual([2]);
    expect(code.to - code.from).toBeGreaterThan(100);
    const table = pieceOf(["| a | b |", "|---|---|", ...lines(3000, (i) => `| row ${i} | ${words} |`), "", "end"].join("\n"), 3003);
    expect(table.head).toEqual([0, 1]);
    const list = pieceOf([...lines(3000, (i) => `- item ${i} ${words}`), "", "end"].join("\n"), 3001);
    expect(list.text.startsWith("- item")).toBe(true);
    expect(list.to - list.from).toBeGreaterThan(50);
  });
  it("reads the text below a long code block as text", () => {
    const doc = ["```", ...lines(900, (i) => (i % 5 ? `row ${i}` : "# in code")), "```", "", "after", "", words];
    const p = pieceOf(doc.join("\n"), 905);
    expect(p.head).toEqual([0]);
    expect(p.text.split("```").length).toBe(3);
    expect(p.text).toMatch(/\n```\n\nafter\n/);
  });
  it("puts the two head lines of a long table in front", () => {
    const doc = ["text", "", "| a | b |", "|---|:-:|", ...lines(5000, (i) => `| row ${i} | ${words} |`)];
    const p = pieceOf(doc.join("\n"), 3000);
    expect(p.text.startsWith("| a | b |\n|---|:-:|\n| row ")).toBe(true);
    expect(p.head).toEqual([2, 3]);
  });
  it("starts at an item of a long list, and moves deep text to the left", () => {
    const list = lines(5000, (i) => (i % 3 ? `  - inner ${i}` : `- item ${i} ${words}`));
    expect(pieceOf(list.join("\n"), 2501).text).toMatch(/^- item /);
    const deep = ["- one item", "", ...lines(3000, (i) => (i % 2 ? "" : `    ${words} ${i}`))];
    expect(pieceOf(deep.join("\n"), 1500).text.startsWith(words)).toBe(true);
  });
  it("never starts above the rest, and starts where it does", () => {
    const doc = parts.join("\n");
    const from = doc.indexOf("## Part 100\n");
    expect(pieceOf(doc, 0, from).text.startsWith("## Part 100\n")).toBe(true);
    expect(pieceOf(doc, 605, from).from).toBe(600);
  });
  it("cuts a very long line, and reaches the end of the text", () => {
    const p = pieceAt(indexLines(`a\n\n${"x".repeat(200_000)}\n\nb`), 2);
    expect(p.text.length).toBe(PIECE_MAX);
    const end = pieceOf(parts.join("\n"), 2999);
    expect(end.to).toBe(3000);
  });
  it("reads where the lines of 10 MB are in a moment", () => {
    const doc = lines(200_000, (i) => (i % 20 ? words : "```")).join("\n");
    const t = performance.now();
    indexLines(doc);
    expect(performance.now() - t).toBeLessThan(1000);
  });
});

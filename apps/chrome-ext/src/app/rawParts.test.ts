// @vitest-environment jsdom
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LONG_LINE_CHARS, type RawPart, RAW_PARTS_FROM_CHARS, rawLineRange, rawPartOf, splitRaw, wrappedRows } from "./rawParts";
import { findSourceElement, sourceLineRange } from "./sourceTarget";
import { RawView } from "./shell/RawView";

const joined = (parts: RawPart[]): string => parts.map((p) => p.text).join("");
const prose = (n: number): string => Array.from({ length: n }, (_, i) => (i % 20 === 0 ? `## Part ${i}` : i % 20 === 19 ? "" : `Line ${i} of the text.`)).join("\n");

/** The parts on a page, as the raw view draws them. */
function drawn(parts: RawPart[]): HTMLElement {
  const root = document.createElement("div");
  const raw = root.appendChild(document.createElement("div"));
  raw.setAttribute("data-fv-raw", "");
  for (const part of parts) {
    const el = raw.appendChild(document.createElement("div"));
    el.setAttribute("data-fv-raw-part", String(part.line));
    if (part.pieces) for (const piece of part.pieces) el.appendChild(document.createElement("span")).textContent = piece;
    else el.textContent = part.text;
  }
  return root;
}

describe("a big file's raw view", () => {
  it("has the whole text in parts the browser skips off screen, not an element per word", () => {
    const text = prose(7_999);
    expect(text.length).toBeGreaterThan(RAW_PARTS_FROM_CHARS);
    const page = document.createElement("div");
    page.innerHTML = renderToStaticMarkup(createElement(RawView, { content: `${text}\n`, ext: "md" }));
    const parts = [...page.querySelectorAll<HTMLElement>("[data-fv-raw-part]")];
    expect(parts.map((p) => p.textContent).join("")).toBe(text);
    expect(parts.length).toBeGreaterThan(30);
    expect(page.querySelectorAll("*").length).toBeLessThan(150);
    expect(parts.every((p) => p.getAttribute("style")?.includes("content-visibility:auto"))).toBe(true);
  });

  it("a small file stays one block", () => {
    const page = renderToStaticMarkup(createElement(RawView, { content: prose(100), ext: "md" }));
    expect(page).not.toContain("data-fv-raw-part");
  });
});

describe("cutting the text", () => {
  it("keeps every character and counts the lines", () => {
    for (const text of ["", "one", "one\n", "\n\n\n", prose(3_001), `${prose(500)}\n\n`, "x\n".repeat(5_000)]) {
      const parts = splitRaw(text, "markdown");
      expect(joined(parts)).toBe(text);
      let line = 1;
      for (const part of parts) {
        expect(part.line).toBe(line);
        expect(part.lines).toBeLessThanOrEqual(200);
        line += part.lines;
      }
    }
  });

  it("a part that starts in a code fence knows the fence's opening line", () => {
    const code = Array.from({ length: 450 }, (_, i) => `const a${i} = "\`\`\`";`).join("\n");
    const parts = splitRaw(`# T\n\n\`\`\`ts title\n${code}\n\`\`\`\n\n${prose(300)}`, "markdown");
    expect(parts[0]!.before).toBe("");
    expect(parts[1]!.before).toBe("```ts title\n");
    expect(parts[2]!.before).toBe("```ts title\n");
    expect(parts.at(-1)!.before).toBe("");
    // Inline code and a shorter mark inside open and close nothing.
    const nested = splitRaw(`\`\`\`a\`\`\` b\n\n~~~~md\n${"~~~\n".repeat(301)}~~~~\n\nend`, "markdown");
    expect(nested[1]!.before).toBe("~~~~md\n");
  });

  it("cuts Markdown before a line that starts something new", () => {
    const parts = splitRaw(prose(2_000), "markdown");
    for (const part of parts.slice(1)) expect(part.text.startsWith("## Part")).toBe(true);
  });

  it("a JSON part knows the brackets it starts in", () => {
    const text = JSON.stringify({ rows: Array.from({ length: 200 }, (_, i) => ({ id: i, text: 'a "}" \\' })) }, null, 2);
    const parts = splitRaw(text, "json");
    expect(joined(parts)).toBe(text);
    expect(parts[1]!.before).toMatch(/^\{"":\[(\{)?$/);
  });

  it("a very long line is a part of its own, in pieces", () => {
    const long = "word, ".repeat(LONG_LINE_CHARS);
    const parts = splitRaw(`a\n${long}\nb`, "text");
    expect(parts.map((p) => [p.line, p.lines])).toEqual([[1, 1], [2, 1], [3, 1]]);
    expect(parts[1]!.pieces!.join("")).toBe(`${long}\n`);
    expect(Math.max(...parts[1]!.pieces!.map((p) => p.length))).toBeLessThanOrEqual(8_000);
    // Never through a character of two halves.
    const faces = splitRaw(`x${"\u{1F600}".repeat(LONG_LINE_CHARS)}`, "text")[0]!.pieces!;
    expect(faces.every((p) => !/[\ud800-\udbff]$/.test(p))).toBe(true);
  });

  it("cuts a 5 MB line in no time, with or without places to cut at", () => {
    for (const line of ["word ".repeat(1_000_000), "x".repeat(5_000_000)]) {
      const from = performance.now();
      splitRaw(line, "text");
      expect(performance.now() - from).toBeLessThan(200);
    }
  });

  it("guesses the height of wrapped lines", () => {
    const [part] = splitRaw(`${"x".repeat(100)}\n\nshort`, "text");
    expect(wrappedRows(part!, 200)).toBe(3);
    expect(wrappedRows(part!, 40)).toBe(5);
  });
});

describe("a line in the parts", () => {
  // The view leaves the empty lines at a file's end out.
  const text = prose(999);
  const root = drawn(splitRaw(text, "markdown"));
  const lines = text.split("\n");

  it("is found by its number, the last one past the end", () => {
    for (const line of [1, 2, 20, 101, 555, 999]) {
      const el = findSourceElement(root, { line }, text)!;
      expect(sourceLineRange(el, { line }, text)!.toString().replace("\n", "")).toBe(lines[line - 1]);
    }
    const last = findSourceElement(root, { line: 9_999 }, text)!;
    expect(sourceLineRange(last, { line: 9_999 }, text)!.toString().trim()).toBe(lines[998]!);
  });

  it("is found by its heading", () => {
    const el = findSourceElement(root, { heading: "part-540" }, text)!;
    expect(sourceLineRange(el, { heading: "part-540" }, text)!.toString()).toBe("## Part 540\n");
    expect(findSourceElement(root, { heading: "part-541" }, text)).toBeNull();
  });

  it("is found when it is one very long line", () => {
    const long = drawn(splitRaw(`a\n${"y".repeat(50_000)}\nb`, "text"));
    const parts = long.querySelectorAll<HTMLElement>("[data-fv-raw-part]");
    expect(rawLineRange(rawPartOf(parts, 2)!, 2).toString()).toContain("yyy");
    expect(rawLineRange(rawPartOf(parts, 3)!, 3).toString()).toBe("b");
  });
});

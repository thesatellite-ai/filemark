import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// Every host (desktop, extension, VS Code) loads this sheet. Two things in
// it used to give the page a sideways scrollbar.
const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

/** The declarations of the first rule with exactly this selector. */
function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, `rule ${selector}`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf("}", at));
}

describe("the document never scrolls sideways", () => {
  it("long words and links wrap", () => {
    expect(rule(".fv-mdx-body")).toMatch(/overflow-wrap:\s*break-word/);
  });

  it("table button labels open to the left, not centred past the edge", () => {
    const tip = rule(".fv-mdx-body .fv-mdx-table-chip[data-tip]::after");
    expect(tip).toMatch(/right:\s*0/);
    expect(tip).not.toMatch(/translateX\(-50%\)/);
  });
});

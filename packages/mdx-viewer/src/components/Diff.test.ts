import { describe, it, expect } from "vitest";
import { drawForTest as draw } from "../drawForTest";

describe("<Diff>", () => {
  it("shows the before and after code blocks", () => {
    const html = draw(
      ["<Diff>", "", "```ts before", "const a = 1;", "```", "", "```ts after", "const b = 2;", "```", "", "</Diff>"].join("\n")
    );
    expect(html).not.toContain("needs two fenced code blocks");
    expect(html).toContain("fv-diff");
    expect(html.indexOf("const a = 1;")).toBeLessThan(html.indexOf("const b = 2;"));
  });

  it("puts the after block on the right even when written first", () => {
    const html = draw(
      ["<Diff>", "", "```ts after", "const b = 2;", "```", "", "```ts before", "const a = 1;", "```", "", "</Diff>"].join("\n")
    );
    expect(html.indexOf("const a = 1;")).toBeLessThan(html.indexOf("const b = 2;"));
  });
});

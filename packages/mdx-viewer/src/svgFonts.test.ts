import { fontAttributes } from "@filemark/core";
import { describe, expect, it } from "vitest";

// Apple's renderer reads the first name of the attribute only, and draws a
// name it does not know without its weight: "system-ui" in bold came out regular.
describe("the font of a saved SVG", () => {
  it("starts with a font every computer has, and keeps the real list as a style", () => {
    const family = 'system-ui, -apple-system, "Segoe UI", sans-serif';
    expect(fontAttributes(family)).toEqual({ "font-family": "Helvetica, Arial, sans-serif", style: `font-family:${family}` });
    expect(fontAttributes("ui-monospace, Menlo, monospace")["font-family"]).toBe("Menlo, Consolas, monospace");
    expect(fontAttributes("ui-serif, Georgia, serif")["font-family"]).toBe("Times New Roman, serif");
  });

  it("does the same for a font that came with the page", () => {
    expect(fontAttributes("KaTeX_Main, serif", (name) => name === "KaTeX_Main")).toEqual({ "font-family": "Times New Roman, serif", style: "font-family:KaTeX_Main, serif" });
  });

  it("leaves other fonts alone", () => expect(fontAttributes("Georgia, serif")).toEqual({ "font-family": "Georgia, serif" }));
});

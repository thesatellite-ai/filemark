import { describe, expect, it } from "vitest";
import { nothingText, skippedText } from "./imageExport";

const skip = (name: string) => ({ name, kind: "diagram" as const, reason: "It has an error." });

describe("what the export says", () => {
  it("names what was skipped, and counts the rest", () => {
    expect(skippedText([])).toBe("");
    expect(skippedText([skip("a")])).toBe(" Skipped 1. a: It has an error.");
    expect(skippedText(["a", "b", "c", "d", "e"].map(skip))).toMatch(/^ Skipped 5\. a: .* b: .* c: .* And 2 more\.$/);
  });

  it("says that there is nothing to save", () => {
    expect(nothingText("plan.md", [])).toBe("There are no diagrams, charts or pictures in plan.md.");
    expect(nothingText("plan.md", [], ["chart"])).toBe("There are no charts in plan.md.");
    expect(nothingText("plan.md", [skip("a")])).toBe("No image could be saved. Skipped 1. a: It has an error.");
  });
});

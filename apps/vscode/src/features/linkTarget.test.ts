import { describe, expect, it } from "vitest";
import { headingLine, headingSlug, splitLink } from "./linkTarget";

describe("splitLink", () => {
  it("splits path and fragment and decodes them", () => {
    expect(splitLink("docs/My%20plan.md#next-steps")).toEqual({ path: "docs/My plan.md", fragment: "next-steps" });
    expect(splitLink("notes.md")).toEqual({ path: "notes.md", fragment: "" });
    expect(splitLink("a.md?raw=1#x")).toEqual({ path: "a.md", fragment: "x" });
  });
  it("keeps text it can't decode", () => {
    expect(splitLink("100%.md").path).toBe("100%.md");
  });
});

describe("headingLine", () => {
  const doc = ["# Plan", "", "## Next steps", "```", "## Next steps", "```", "## Next steps", "### Cedar & Bob!"];
  it("finds a heading by its id", () => {
    expect(headingSlug("Cedar & Bob!")).toBe("cedar--bob");
    expect(headingLine(doc, "next-steps")).toBe(2);
    expect(headingLine(doc, "cedar--bob")).toBe(7);
  });
  it("counts repeated headings, not those in code", () => {
    expect(headingLine(doc, "next-steps-1")).toBe(6);
  });
  it("gives null for an unknown id", () => {
    expect(headingLine(doc, "nowhere")).toBeNull();
    expect(headingLine(doc, "")).toBeNull();
  });
});

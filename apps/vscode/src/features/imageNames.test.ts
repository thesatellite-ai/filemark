import { describe, expect, it } from "vitest";
import { filterFor, freeName, plainName } from "./imageNames";

describe("freeName", () => {
  it("keeps a name that is free", () => {
    expect(freeName("plan.png", new Set())).toBe("plan.png");
  });
  it("numbers a name that is taken", () => {
    expect(freeName("plan.png", new Set(["plan.png"]))).toBe("plan-2.png");
    expect(freeName("plan.png", new Set(["plan.png", "plan-2.png"]))).toBe("plan-3.png");
    expect(freeName("notes", new Set(["notes"]))).toBe("notes-2");
  });
});

describe("plainName", () => {
  it("drops folders", () => {
    expect(plainName("../../etc/flow.svg")).toBe("flow.svg");
    expect(plainName("a\\b.png")).toBe("b.png");
  });
  it("never gives an empty or parent name", () => {
    expect(plainName("..")).toBe("image");
    expect(plainName("")).toBe("image");
  });
});

describe("filterFor", () => {
  it("offers the file's own type", () => {
    expect(filterFor("flow.svg")).toEqual({ SVG: ["svg"] });
    expect(filterFor("chart.PNG")).toEqual({ PNG: ["png"] });
  });
  it("offers none without a type", () => {
    expect(filterFor("image")).toBeUndefined();
  });
});

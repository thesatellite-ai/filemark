import { describe, expect, it } from "vitest";
import { forgetClosed, keepRead, keptRead, keptTexts, READS_KEPT, READ_CHARS_KEPT } from "./keptReads";

// The kept reads of long documents: a return to a tab is drawn at once, and memory stays bounded.
describe("kept reads", () => {
  it("finds a read only for the same text read the same way, and keeps the last few", () => {
    forgetClosed([]);
    keepRead("text a", "how", "a", { n: "a" });
    expect(keptRead("text a", "how")).toEqual({ n: "a" });
    expect(keptRead("text a changed", "how")).toBeNull();
    expect(keptRead("text a", "other how")).toBeNull();
    for (let i = 0; i < READS_KEPT + 2; i++) keepRead(`text ${i}`, "how", `f${i}`, i);
    expect(keptTexts()).toHaveLength(READS_KEPT);
    expect(keptRead("text a", "how")).toBeNull();
    expect(keptRead(`text ${READS_KEPT + 1}`, "how")).toBe(READS_KEPT + 1);
  });

  it("a read used again is the newest, so it is the last to go", () => {
    forgetClosed([]);
    for (let i = 0; i < READS_KEPT; i++) keepRead(`t${i}`, "how", `f${i}`, i);
    keptRead("t0", "how");
    keepRead("new", "how", "fn", "n");
    expect(keptRead("t0", "how")).toBe(0);
    expect(keptRead("t1", "how")).toBeNull();
  });

  it("keeps no more text than the limit, but always the newest", () => {
    forgetClosed([]);
    const half = "x".repeat(READ_CHARS_KEPT / 2 + 1);
    keepRead(half + "1", "how", "a", 1);
    keepRead(half + "2", "how", "b", 2);
    expect(keptTexts()).toHaveLength(1);
    expect(keptRead(half + "2", "how")).toBe(2);
    keepRead("y".repeat(READ_CHARS_KEPT * 2), "how", "c", 3);
    expect(keptTexts()).toHaveLength(1);
  });

  it("drops the reads of files whose tabs are closed", () => {
    forgetClosed([]);
    keepRead("a", "how", "a.md", 1);
    keepRead("b", "how", "b.md", 2);
    keepRead("c", "how", undefined, 3);
    forgetClosed(["b.md"]);
    expect(keptRead("a", "how")).toBeNull();
    expect(keptRead("b", "how")).toBe(2);
    expect(keptRead("c", "how")).toBe(3);
  });
});

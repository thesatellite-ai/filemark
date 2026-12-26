import { describe, expect, it } from "vitest";
import { keep } from "@filemark/core";

// The kept parsed documents (useKept) are what makes a tab come back at once.
describe("kept documents", () => {
  const MB = 1_000_000;

  it("reuses a value only while every input is the same", () => {
    let made = 0;
    const make = () => ({ n: ++made });
    const body = "# Title";
    const first = keep("t1:body", [body], make);
    expect(keep("t1:body", [body], make)).toBe(first);
    expect(keep("t1:body", ["# Title changed on disk"], make)).not.toBe(first);
    expect(made).toBe(2);
  });

  it("fifteen 1 MB files never stay kept together", () => {
    const made: string[] = [];
    for (let i = 0; i < 15; i++) keep(`big${i}:body`, [`text ${i}`], () => made.push(`big${i}`), MB);
    // The newest two still fit; asking for them makes nothing again.
    keep("big14:body", ["text 14"], () => made.push("again 14"), MB);
    keep("big13:body", ["text 13"], () => made.push("again 13"), MB);
    expect(made).toHaveLength(15);
    // An early one was let go, so it is made again.
    keep("big0:body", ["text 0"], () => made.push("again 0"), MB);
    expect(made.at(-1)).toBe("again 0");
  });

  it("keeps the value just asked for even when it alone is over the limit", () => {
    let made = 0;
    const huge = "x";
    keep("huge:body", [huge], () => ++made, 50 * MB);
    keep("huge:body", [huge], () => ++made, 50 * MB);
    expect(made).toBe(1);
  });
});

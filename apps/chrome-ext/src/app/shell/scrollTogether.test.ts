// @vitest-environment jsdom
import { SCROLL_CLAIM_EVENT } from "@filemark/core";
import { describe, expect, it } from "vitest";
import { attachSide, followerTop, setScrollTogether, sideChangedFile } from "./scrollTogether";

/** A scroll box with headings at fixed places; jsdom has no layout, so it is set by hand. */
function box(height: number, headings: [string, number][], top = 0): HTMLElement {
  const el = document.createElement("div");
  Object.defineProperty(el, "scrollHeight", { value: height });
  Object.defineProperty(el, "clientHeight", { value: 500 });
  Object.defineProperty(el, "scrollTop", { value: top, writable: true });
  el.getBoundingClientRect = () => ({ top: 0 }) as DOMRect;
  for (const [text, at] of headings) {
    const h = document.createElement("h2");
    h.textContent = text;
    h.getBoundingClientRect = () => ({ top: at - el.scrollTop }) as DOMRect;
    h.getClientRects = () => [{}] as unknown as DOMRectList;
    el.append(h);
  }
  return el;
}

describe("where the following side goes", () => {
  it("lines up a heading both sides have", () => {
    const a = box(5000, [["Intro", 0], ["Setup", 1000], ["Use", 3000]], 1000);
    const b = box(9000, [["Intro", 0], ["Setup", 4000], ["Use", 6000]]);
    expect(followerTop(a, b)).toBe(4000);
  });

  it("keeps the same share of the way to the next heading", () => {
    const a = box(5000, [["Setup", 1000], ["Use", 3000]], 2000);
    const b = box(9000, [["Setup", 4000], ["Use", 5000]]);
    expect(followerTop(a, b)).toBe(4500);
  });

  it("uses the share of the whole file when the other side lacks the heading", () => {
    const a = box(4500, [["Only here", 1000]], 2000);
    const b = box(8500, [["Else", 10]]);
    expect(followerTop(a, b)).toBe(4000);
  });

  it("tells a heading that comes twice apart by its count", () => {
    const a = box(5000, [["Notes", 500], ["Notes", 2000]], 2000);
    const b = box(9000, [["Notes", 1000], ["Notes", 7000]]);
    expect(followerTop(a, b)).toBe(7000);
  });

  it("stays at the top when a side does not scroll", () => {
    expect(followerTop(box(400, []), box(9000, []))).toBe(0);
  });
});

describe("which side leads", () => {
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(null)));
  /** Two sides; records where the right one is sent. */
  function sides() {
    const left = box(5000, [["Setup", 1000]], 1000);
    const right = box(9000, [["Setup", 4000]]);
    const moves: number[] = [];
    right.scrollTo = ((o: ScrollToOptions) => moves.push(o.top!)) as typeof right.scrollTo;
    const undo = [attachSide("left", left), attachSide("right", right)];
    setScrollTogether(true);
    return { left, right, moves, done: () => undo.forEach((u) => u()) };
  }

  it("follows a jump the reader made, which claims the scroll", async () => {
    const { left, moves, done } = sides();
    left.dispatchEvent(new Event(SCROLL_CLAIM_EVENT));
    left.dispatchEvent(new Event("scroll"));
    await frame();
    expect(moves).toEqual([4000]);
    done();
  });

  it("does not follow a scroll nobody asked for, such as a restored place", async () => {
    const { left, moves, done } = sides();
    sideChangedFile("left");
    left.dispatchEvent(new Event("scroll"));
    await frame();
    expect(moves).toEqual([]);
    done();
  });

  it("is off until turned on", async () => {
    const { left, moves, done } = sides();
    setScrollTogether(false);
    left.dispatchEvent(new Event("wheel"));
    left.dispatchEvent(new Event("scroll"));
    await frame();
    expect(moves).toEqual([]);
    done();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepPlace, noteSoon, placesKept } from "../../src/renderer/src/reading/place";

// The remembered place points at a drawn block. When the last tab of a
// document closes, the box stays on screen with no document in it; the place
// must be forgotten then, or the old block keeps the whole closed document
// in memory (BIG_FILES.md, "Memory with many tabs").

function shownDocument(): { box: HTMLElement; root: HTMLElement } {
  const box = document.createElement("div");
  box.setAttribute("data-fv-viewer-scroll", "");
  const root = document.createElement("div");
  root.dataset.fvFile = "f1:Big.md";
  const block = document.createElement("p");
  block.dataset.line = "40";
  block.textContent = "Cedar notes";
  root.append(block);
  box.append(root);
  document.body.append(box);
  return { box, root };
}

describe("reading place", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    document.elementFromPoint = () => document.querySelector("[data-line]");
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
    keepPlace([]);
  });

  it("forgets the place when the box shows no document any more", () => {
    const { box, root } = shownDocument();
    noteSoon(box);
    vi.advanceTimersByTime(200);
    expect(placesKept()).toBe(1);
    root.remove();
    keepPlace([]);
    expect(placesKept()).toBe(0);
  });

  it("forgets the place when the box is gone", () => {
    const { box } = shownDocument();
    noteSoon(box);
    vi.advanceTimersByTime(200);
    expect(placesKept()).toBe(1);
    box.remove();
    keepPlace([]);
    expect(placesKept()).toBe(0);
  });

  it("keeps the place of a document still shown", () => {
    const { box } = shownDocument();
    noteSoon(box);
    vi.advanceTimersByTime(200);
    keepPlace([]);
    expect(placesKept()).toBe(1);
  });
});

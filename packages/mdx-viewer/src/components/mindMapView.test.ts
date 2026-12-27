import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { drawMindMap, type MindMapClass } from "./mindMapView";

// markmap with its drawing left out: what it was asked to do, in order.
const calls: string[] = [];
let extent: () => [[number, number], [number, number]];
class Fake {
  zoom = { extent: (of: typeof extent) => (extent = of) };
  async setData() { calls.push("data"); }
  async renderData() { calls.push("measure"); }
  async fit() { calls.push("fit"); }
  async rescale() {}
  destroy() { calls.push("destroy"); }
}

let size = { width: 0, height: 0 };
let resized: () => void;
let watching = false;
const svg = { getBoundingClientRect: () => size } as unknown as SVGSVGElement;
const draw = () => drawMindMap(Fake as unknown as MindMapClass, svg, {}, {});
const settle = () => new Promise((r) => setTimeout(r));

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("ResizeObserver", class {
    constructor(changed: () => void) { resized = changed; }
    observe() { watching = true; }
    disconnect() { watching = false; }
  });
});
afterEach(() => vi.unstubAllGlobals());

it("fits a map that can be seen right away, once", async () => {
  size = { width: 700, height: 420 };
  draw();
  await settle();
  resized();
  await settle();
  expect(calls).toEqual(["data", "fit"]);
});

it("waits with a hidden map, then measures and fits it when it is shown", async () => {
  size = { width: 0, height: 0 };
  const map = draw();
  await settle();
  await map.fit();
  resized();
  expect(calls).toEqual(["data"]);
  size = { width: 700, height: 420 };
  resized();
  await settle();
  resized();
  await settle();
  expect(calls).toEqual(["data", "measure", "fit"]);
});

it("never zooms with a size of 0, so no NaN gets into the page", () => {
  size = { width: 700, height: 420 };
  draw();
  expect(extent()).toEqual([[0, 0], [700, 420]]);
  size = { width: 0, height: 0 };
  expect(extent()).toEqual([[0, 0], [1, 1]]);
});

it("does nothing more once it is gone", async () => {
  size = { width: 700, height: 420 };
  const map = draw();
  map.destroy();
  await settle();
  expect(watching).toBe(false);
  expect(calls).toEqual(["data", "destroy"]);
});

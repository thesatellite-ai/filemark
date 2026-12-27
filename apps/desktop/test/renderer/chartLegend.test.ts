import { act, createElement, cloneElement, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import * as recharts from "../../../../packages/chart/node_modules/recharts";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { areaRenderer } from "../../../../packages/chart/src/renderers/area";
import { barRenderer } from "../../../../packages/chart/src/renderers/bar";
import { lineRenderer } from "../../../../packages/chart/src/renderers/line";
import { pieRenderer } from "../../../../packages/chart/src/renderers/pie";

// The label of a slice at the bottom ("LinkedIn 17%") was drawn over the legend.

const WIDTH = 600;
const HEIGHT = 260;
const HALF_LINE = 8;
let legendHeight = 0;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom lays nothing out: Recharts reads these for the size of the legend.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDTH);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("recharts-legend-wrapper") ? legendHeight : 0;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function draw(options: object): Promise<HTMLElement> {
  const names = ["Google", "LinkedIn", "Mail"];
  const element = pieRenderer.render({
    height: HEIGHT,
    animate: false,
    data: { data: names.map((name, i) => ({ name, value: [48000, 12000, 9000][i]! })), series: [] } as never,
    options: { type: "pie", height: HEIGHT, showLegend: true, ...options } as never,
    recharts: { ...recharts, ResponsiveContainer: ({ children }: { children: ReactElement<object> }) => cloneElement(children, { width: WIDTH, height: HEIGHT } as object) } as never,
    palette: { series: () => "#111" } as never,
    formatter: { format: String } as never,
  });
  const box = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(box).render(createElement("div", null, element as ReactElement)));
  return box;
}

it.each([[{ donut: true }, 20], [{}, 20], [{ donut: true }, 60]])("no label reaches the legend: %o, legend %i high", async (options, height) => {
  legendHeight = height;
  const box = await draw(options);
  const labels = [...box.querySelectorAll<SVGTextElement>("text")].filter((t) => /%$/.test(t.textContent ?? ""));
  expect(labels.map((l) => l.textContent)).toEqual(["Google 70%", "LinkedIn 17%", "Mail 13%"]);
  const legend = box.querySelector<HTMLElement>(".recharts-legend-wrapper")!;
  const top = HEIGHT - parseFloat(legend.style.bottom) - height;
  for (const label of labels) {
    expect(Number(label.getAttribute("y")) + HALF_LINE).toBeLessThanOrEqual(top);
    expect(Number(label.getAttribute("y")) - HALF_LINE).toBeGreaterThanOrEqual(0);
  }
});

it("the total stands in the middle of the ring", async () => {
  legendHeight = 20;
  const box = await draw({ donut: true, showTotal: true });
  const total = [...box.querySelectorAll("text")].find((t) => t.textContent === "69000")!;
  expect([Number(total.getAttribute("x")), Number(total.getAttribute("y"))]).toEqual([WIDTH / 2, 30 + (HEIGHT - 30 - 34 - 20) / 2]);
});

it.each([["line", lineRenderer], ["bar", barRenderer], ["area", areaRenderer]])("the title of the x axis stays above the legend: %s", async (type, renderer) => {
  legendHeight = 20;
  const element = (renderer.render as (ctx: never) => unknown)({
    height: HEIGHT,
    animate: false,
    data: { data: [{ month: "Jan", a: 1, b: 2 }, { month: "Feb", a: 3, b: 4 }], series: [{ key: "a", label: "a" }, { key: "b", label: "b" }], xLabel: "month" },
    options: { type, x: "month", height: HEIGHT, showLegend: true },
    recharts: { ...recharts, ResponsiveContainer: ({ children }: { children: ReactElement<object> }) => cloneElement(children, { width: WIDTH, height: HEIGHT } as object) },
    palette: { series: () => "#111" },
    formatter: { format: String },
  } as never);
  const box = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(box).render(createElement("div", null, element as ReactElement)));
  const title = [...box.querySelectorAll("text")].find((t) => t.textContent === "month")!;
  const legend = box.querySelector<HTMLElement>(".recharts-legend-wrapper")!;
  expect(Number(title.getAttribute("y"))).toBeLessThanOrEqual(HEIGHT - parseFloat(legend.style.bottom) - legendHeight); // its bottom edge
});

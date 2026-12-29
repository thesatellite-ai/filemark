import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RawView } from "@/app/shell/RawView";

// Turning wrapping on in the raw view of a big file moved the reader away: the
// parts above the screen got another height, and nothing kept the line.

const seen = vi.hoisted(() => ({ asked: [] as number[] }));
vi.mock("@/app/lineAt", async (real) => ({
  ...(await real<typeof import("@/app/lineAt")>()),
  lineAtTop: () => 1234,
  // The line stands 500 px too low until the box is scrolled.
  lineTop: (box: HTMLElement, line: number) => (seen.asked.push(line), 1500 - box.scrollTop),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const box = document.body.appendChild(document.createElement("div"));
box.setAttribute("data-fv-viewer-scroll", "");
const root = createRoot(box);
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const wrap = () => act(async () => [...box.querySelectorAll("button")].find((b) => b.textContent!.includes("Wrap"))!.click());

it("wrapping keeps the line at the top of a big file's raw view", async () => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  await act(async () => root.render(createElement(RawView, { content: "Plain words of a line.\n".repeat(6000), ext: "md" })));
  box.scrollTop = 1000;
  await wrap();
  // On the next frames, however late they come.
  await vi.waitFor(() => expect(box.scrollTop).toBe(1500), 5000);
  expect(seen.asked[0]).toBe(1234);
  // Once the reader scrolls, it lets go.
  box.dispatchEvent(new Event("wheel"));
  box.scrollTop = 200;
  await act(async () => new Promise<void>((done) => setTimeout(done, 100)));
  expect(box.scrollTop).toBe(200);
});

import { act, createElement, type FunctionComponent } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { Viewer } from "@/app/shell/Viewer";
import { useLibrary } from "@/app/store";
import { createHost } from "../../src/renderer/src/host";

// The raw view of a big file has one element for 100 lines and more. A jump
// from the Tasks panel marked all of them, and stopped at the first.

const reveal = vi.hoisted(() => vi.fn((_box: HTMLElement | null, _el: HTMLElement, _part: Range | null) => () => {}));
vi.mock("@/app/sourceTarget", async (real) => ({ ...(await real<typeof import("@/app/sourceTarget")>()), revealSourceTarget: reveal }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
setHost({ ...createHost("0.0.0", true), assets: undefined });

const TASK = "- [ ] Paint the harbour gate";
const HEADING = "## The harbour gate";
const FRONT = ["---", "title: Harbour", "---"];
const body = Array.from({ length: 4000 }, (_, i) => (i === 2500 ? TASK : i === 2600 ? HEADING : `Line ${i} of a long file, plain words only.`));

const box = document.body.appendChild(document.createElement("div"));
const root = createRoot(box);
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("a jump in the raw view of a big file marks the one line it was for", async () => {
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("fetch", async () => ({ ok: true, text: async () => [...FRONT, ...body].join("\n") }));
  const file = { id: "gate", name: "gate.md", ext: "md", path: "gate.md", sourceUrl: "file:///gate.md" };
  useLibrary.setState({ files: { gate: file }, activeFileId: "gate", fileViews: { gate: "raw" } } as never);
  await act(async () => root.render(createElement(Viewer as FunctionComponent<{ fileId: string }>, { fileId: "gate" })));
  await vi.waitFor(() => expect(box.querySelector("[data-fv-raw-part]")).not.toBeNull(), 5000);
  const jump = async (target: object): Promise<string | undefined> => {
    reveal.mockClear();
    await act(async () => useLibrary.setState({ scrollTarget: { fileId: "gate", rev: Math.random(), ...target } } as never));
    await vi.waitFor(() => expect(reveal).toHaveBeenCalled(), 5000);
    return reveal.mock.calls[0]?.[2]?.toString().trimEnd();
  };
  // A task's line counts from the end of the frontmatter.
  expect(await jump({ kind: "task", line: 2501 })).toBe(TASK);
  expect(await jump({ kind: "source", line: FRONT.length + 2501 })).toBe(TASK);
  expect(await jump({ kind: "source", heading: "The harbour gate" })).toBe(HEADING);
});

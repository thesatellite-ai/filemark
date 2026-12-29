import { beforeEach, describe, expect, it } from "vitest";
import { useLibrary } from "@/app/store";
import { contentRequests } from "../../src/renderer/src/requests/content";
import { coreRequests } from "../../src/renderer/src/requests/core";
import { renderedLineAt, sideOf } from "../../src/renderer/src/sideView";
import { setRoom, useSplit } from "../../src/renderer/src/split";
import type { SideAnswer } from "../../src/shared/requests/core";

/** An element drawn from `top` to `bottom` (jsdom draws nothing). */
function drawn<T extends Element>(el: T, top: number, bottom: number): T {
  el.getBoundingClientRect = () => ({ top, bottom, height: bottom - top, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) });
  return el;
}

/**
 * A box with: a heading (line 1), a paragraph of lines 3 to 6 drawn 20 px
 * apart, its lines ending in <br>, and a code block (fence on line 8, code on
 * lines 9 to 11).
 */
function box(): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = '<h1 data-line="1">Title</h1><p data-line="3" data-line-end="6">a<br>b<br>c<br>d</p><pre data-line="8" data-line-end="12"><span class="line">x</span><span class="line">y</span><span class="line">z</span></pre>';
  drawn(root.querySelector("h1")!, 0, 30);
  const p = drawn(root.querySelector("p")!, 40, 120);
  p.querySelectorAll("br").forEach((br, i) => drawn(br, 40 + 20 * i, 60 + 20 * i));
  const pre = drawn(root.querySelector("pre")!, 130, 200);
  pre.querySelectorAll(".line").forEach((l, i) => drawn(l, 140 + 20 * i, 160 + 20 * i));
  return root;
}

describe("the line in sight", () => {
  it("is the line at that height inside a block, not the block's first line", () => {
    const root = box();
    expect(renderedLineAt(root, 10, "down")).toBe(1);
    expect(renderedLineAt(root, 45, "down")).toBe(3);
    expect(renderedLineAt(root, 85, "down")).toBe(5);
    expect(renderedLineAt(root, 110, "down")).toBe(6);
    expect(renderedLineAt(root, 165, "down")).toBe(10);
  });

  it("between blocks: the next one going down, the last one going up", () => {
    const root = box();
    expect(renderedLineAt(root, 35, "down")).toBe(3);
    expect(renderedLineAt(root, 35, "up")).toBe(1);
  });

  it("below the last block going up: that block's last line, all of it is in sight", () => {
    expect(renderedLineAt(box(), 250, "up")).toBe(12);
  });
});

describe("the other side", () => {
  beforeEach(() => {
    useSplit.setState({ split: null, cramped: false });
    setRoom(2000);
  });

  it("is an error with one side, and with the other side hidden", () => {
    expect(sideOf(undefined)).toBe("left");
    expect(() => sideOf(true)).toThrow(/one side, so it has no other side/);
    useSplit.setState({ split: { side: "right", ratio: 0.5, other: { tabs: [], active: null, pinned: [], preview: null, scroll: {} } } });
    expect(sideOf(true)).toBe("left");
    setRoom(300);
    expect(() => sideOf(true)).toThrow(/left side is hidden/);
  });

  it("side show gives the view with one side too, as after side close", async () => {
    useLibrary.setState({ activeFileId: "f1:a.md", fileViews: { "f1:a.md": "raw" } });
    const answer = (await coreRequests.side({ ask: "side", action: { kind: "show" } })) as SideAnswer;
    expect(answer.views.left).toBe("raw");
  });
});

it("view set mode says so when no document is shown, as there is no view to change", async () => {
  useLibrary.setState({ activeFileId: null, fileViews: {} });
  await expect(contentRequests["view.set"]({ ask: "view.set", name: "mode", value: "raw" } as never)).rejects.toThrow(/No document is shown/);
  expect(useLibrary.getState().fileViews).toEqual({});
});

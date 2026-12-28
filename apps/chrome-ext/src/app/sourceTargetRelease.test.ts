// @vitest-environment jsdom
import { SCROLL_CLAIM_EVENT } from "@filemark/core";
import { expect, it } from "vitest";
import { revealSourceTarget } from "./sourceTarget";

// A jump keeps following its target while the page grows, then lets it go.
// Once it has ended, nothing may still hold the target: on a big document the
// target holds the whole document, which stayed in memory after its tab was
// left or closed (packages/mdx-viewer/BIG_FILES.md, "Memory with many tabs").

// The app's types have no Node definitions, so Node's modules are named here.
const NODE_V8 = "node:v8";
const NODE_VM = "node:vm";
const v8 = (await import(/* @vite-ignore */ NODE_V8)) as { setFlagsFromString(flags: string): void };
const vm = (await import(/* @vite-ignore */ NODE_VM)) as { runInNewContext(code: string): unknown };
v8.setFlagsFromString("--expose-gc");
const gc = vm.runInNewContext("gc") as () => void;

/** Jumps to a block in a box of its own, ends the following, and returns a
 *  weak link to the block, which is then removed from the page. */
function jumpAndLeave(box: HTMLElement): WeakRef<HTMLElement> {
  const el = document.createElement("p");
  el.textContent = "Cedar notes";
  box.append(el);
  revealSourceTarget(box, el, null)();
  box.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
  el.remove();
  return new WeakRef(el);
}

it("a jump that has ended does not keep its target in memory", async () => {
  const box = document.createElement("div");
  box.scrollTo = () => {}; // jsdom does not scroll
  document.body.append(box);
  const target = jumpAndLeave(box);
  for (let i = 0; i < 5 && target.deref(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    gc();
  }
  expect(target.deref()).toBeUndefined();
});

import { drawTo, SCROLL_CLAIM_EVENT, whenRead } from "@filemark/core";
import { frontmatterLineOffset } from "@filemark/mdx";
import { findSourceElement, revealSourceTarget, sourceLineRange } from "@/app/sourceTarget";
import { rawViewLineAt, renderedLineAt } from "@/app/lineAt";

export { renderedLineAt };
import { useLibrary } from "@/app/store";
import type { PaneSide } from "../../shared/contract";
import type { ScrollTo } from "../../shared/requests/content";
import { addressOf } from "./library";
import { RequestError } from "./requests/handlers";
import { activeSide, hiddenSide, otherShownId, useSplit, viewOf } from "./split";

/*
 * One side of the window for the command line: its box, the lines in sight,
 * and scrolling it. Works on either side without moving the focus.
 */

/** The scroll counts as done when it has not moved for this many frames. */
const CALM_FRAMES = 6;
/** Longest wait for a scroll to end before the answer is given anyway. */
const SETTLE_LIMIT_MS = 2000;
/** A page up or down keeps this share of the view in sight, as Page Down does. */
const PAGE_SHARE = 0.9;

/** The active side, or the other one (`--side`); checked against what the window has. */
export function sideOf(other: boolean | undefined): PaneSide {
  const active = activeSide();
  if (!other) return active;
  if (!useSplit.getState().split) throw new RequestError("invalid", "The window shows one side, so it has no other side. To open one: filemark open FILE --side");
  const side: PaneSide = active === "left" ? "right" : "left";
  if (hiddenSide() === side) throw new RequestError("invalid", `The ${side} side is hidden: the window is too narrow for both. Widen it, or make it the active side: filemark side focus ${side}`);
  return side;
}

/** The scroll box of a side: the active one is the box the rest of the app knows. */
export function boxOf(side: PaneSide): HTMLElement | null {
  return document.querySelector<HTMLElement>(side === activeSide() ? "[data-fv-viewer-scroll]" : "[data-fv-pane-scroll]");
}

/** The id of the file a side shows. */
export function shownOn(side: PaneSide): string | null {
  return side === activeSide() ? useLibrary.getState().activeFileId : otherShownId();
}

/** The file's text, for where its frontmatter ends: the viewer's copy for the active side, else read from disk. */
async function textOf(side: PaneSide, id: string): Promise<string> {
  const s = useLibrary.getState();
  if (side === activeSide() && s.liveSourceId === id) return s.liveSource;
  const file = s.files[id];
  if (!file) return "";
  try {
    return new TextDecoder().decode(await window.filemarkDesktop.readFile(addressOf(file)));
  } catch {
    return "";
  }
}

const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));

/** Waits until the box has stopped scrolling (a smooth jump, the other side following), with a time limit. */
export async function settled(box: HTMLElement): Promise<void> {
  const deadline = performance.now() + SETTLE_LIMIT_MS;
  let top = box.scrollTop;
  let calm = 0;
  while (calm < CALM_FRAMES && performance.now() < deadline) {
    await frame();
    calm = box.scrollTop === top ? calm + 1 : 0;
    top = box.scrollTop;
  }
}

/** First and last line of the file in sight, as lines on disk (from 1), or null where the view can't tell. */
export async function linesInSight(side: PaneSide): Promise<{ first: number; last: number } | null> {
  const box = boxOf(side);
  const id = shownOn(side);
  if (!box || !id || viewOf(side) === "github") return null;
  // A long document drawn by section: the parts on screen are drawn first,
  // so the answer is the lines there, not the drawn blocks around boxes not
  // drawn yet. One still being read draws them once it is read.
  if (!drawTo(box, { top: box.scrollTop }) && (await whenRead(box))) drawTo(box, { top: box.scrollTop });
  const view = box.getBoundingClientRect();
  const top = view.top + 1;
  const bottom = view.top + box.clientHeight - 1;
  const rawFirst = rawViewLineAt(box, top);
  if (rawFirst !== undefined) {
    const rawLast = rawViewLineAt(box, bottom);
    return rawFirst === null || rawLast == null ? null : { first: rawFirst, last: rawLast };
  }
  const offset = frontmatterLineOffset(await textOf(side, id));
  const first = renderedLineAt(box, top, "down");
  const last = renderedLineAt(box, bottom, "up");
  return first === null || last === null ? null : { first: first + offset, last: last + offset };
}

/** How many lines a file has on disk (a last line break ends a line, it starts none). */
function linesIn(text: string): number {
  if (!text) return 0;
  return text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/**
 * Scrolls a side. A line or heading goes through the same jump as a link or
 * `open FILE:LINE`: the active side's through the viewer (so Back returns),
 * the other side's straight to its box. Either way, with the sides scrolling
 * together, the other side follows.
 */
export async function scrollSide(side: PaneSide, to: ScrollTo): Promise<void> {
  const box = boxOf(side);
  const id = shownOn(side);
  if (!box || !id) throw new RequestError("invalid", `The ${side} side shows no file.`);
  if (to.kind === "line" || to.kind === "heading") {
    const at = to.kind === "line" ? { line: to.line } : { heading: to.heading };
    const text = await textOf(side, id);
    // A line past the end is not there (the viewer would go to the last one).
    const past = to.kind === "line" && to.line > linesIn(text);
    let el = past ? null : findSourceElement(box, at, text);
    // A long file still being read shows its first part only: look again
    // once the whole file is read (whenRead answers false when none is).
    if (!el && !past && (await whenRead(box))) el = findSourceElement(box, at, text);
    // A heading is a heading element, or its line in the raw view.
    if (!el || (to.kind === "heading" && !el.matches("h1,h2,h3,h4,h5,h6,[data-fv-raw] .line,[data-fv-raw-part]"))) {
      throw new RequestError("not_found", to.kind === "line" ? `The ${side} side has nothing at line ${to.line}.` : `The ${side} side's file has no heading "${to.heading}". See them: filemark run go-to-heading --choices`);
    }
    if (side === activeSide()) await useLibrary.getState().openLocation(id, at);
    else {
      el.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT, { bubbles: true }));
      revealSourceTarget(box, el, sourceLineRange(el, at, text));
    }
  } else {
    box.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT, { bubbles: true }));
    const page = box.clientHeight * PAGE_SHARE;
    const top = { top: 0, bottom: box.scrollHeight, "page-up": box.scrollTop - page, "page-down": box.scrollTop + page }[to.kind];
    box.scrollTo({ top, behavior: "instant" });
  }
  // The jump starts on the viewer's next render; wait for it to start, then end.
  await frame();
  await frame();
  await settled(box);
}

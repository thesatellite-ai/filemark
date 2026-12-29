/**
 * A long document shows its first screen first. The viewer marks its body
 * with LAZY_ATTR, and its CSS gives each top-level block that is not drawn yet
 * `content-visibility: auto`: the browser lays out only the blocks near the
 * screen. Every block stays in the page, so find, links and headings see it.
 *
 * Blocks are then drawn a few each frame, the ones near the screen first. A
 * drawn block gets DRAWN_ATTR and is laid out as usual from then on, so after
 * a moment the page is exactly what it is without any of this.
 *
 * A block not drawn yet has a guessed height, so:
 * - drawing blocks above the screen moves the page back by what they changed,
 *   and what is on screen stays where it is;
 * - a box about to scroll to a saved place draws the blocks above that place
 *   first (drawBlocksTo), so the place shows the same text as when it was saved;
 * - a jump (SCROLL_CLAIM_EVENT) or find in page (FIND_OPEN_EVENT; the body
 *   carries FIND_OPEN_ATTR too) draws all of them at once: a place found among
 *   guessed heights would be wrong, and a smooth scroll would end in the wrong
 *   place when blocks above it change while it runs.
 */
import { FIND_OPEN_EVENT, SCROLL_CLAIM_EVENT, type ScrollClaim } from "./find";
import { drawTo } from "./sections";

export const LAZY_ATTR = "data-fv-lazy";
export const DRAWN_ATTR = "data-fv-drawn";

/** Blocks this many screen heights above or below the screen are drawn first. */
const NEAR_SCREENS = 1;
/** Blocks drawn in a frame besides those near the screen: about 8 ms of work. */
const BATCH = 100;
/** While the reader scrolls, and this long after, only blocks near the screen
 *  are drawn: each drawing moves the page below it, which costs a frame. */
const SCROLL_QUIET_MS = 150;
/** Blocks drawn between two looks at where the drawing got to. */
const CHUNK = 100;

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** A folded block has no box; the next one with a box stands for it. */
function boxAt(blocks: Element[], i: number): DOMRect | null {
  for (let j = i; j < blocks.length; j++) {
    const r = blocks[j]!.getBoundingClientRect();
    if (r.width || r.height) return r;
  }
  return null;
}

/** The place of the first block that ends below `y` (in window coordinates);
 *  `blocks.length` when none does. */
export function blockEndingBelow(blocks: Element[], y: number): number {
  let lo = 0;
  let hi = blocks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const r = boxAt(blocks, mid);
    if (r && r.bottom <= y) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const drawn = (el: Element): boolean => el.hasAttribute(DRAWN_ATTR);

/** Draws the blocks at these places. When one is above the block at the top
 *  of the screen, the page moves back by what they changed, so that block
 *  stays where it is. Otherwise the browser lays them out with the frame. */
function draw(scroller: HTMLElement | null, blocks: Element[], at: number[]): void {
  if (!at.length) return;
  const top = scroller ? blockEndingBelow(blocks, scroller.getBoundingClientRect().top) : 0;
  const anchor = at.some((i) => i < top) ? blocks[top] : undefined;
  const before = anchor?.getBoundingClientRect().top;
  for (const i of at) blocks[i]!.setAttribute(DRAWN_ATTR, "");
  if (!scroller || !anchor || before === undefined) return;
  const moved = anchor.getBoundingClientRect().top - before;
  if (Math.abs(moved) >= 1) scroller.scrollTop += moved;
}

/** Places of the blocks on and near the screen that are not drawn yet. */
function nearScreen(scroller: HTMLElement | null, blocks: Element[]): number[] {
  if (!scroller) return [];
  const box = scroller.getBoundingClientRect();
  const margin = box.height * NEAR_SCREENS;
  const at: number[] = [];
  const to = Math.min(blockEndingBelow(blocks, box.bottom + margin), blocks.length - 1);
  for (let i = blockEndingBelow(blocks, box.top - margin); i <= to; i++) if (!drawn(blocks[i]!)) at.push(i);
  return at;
}

/**
 * Draws the blocks of a lazy body: the ones near the screen at once, the rest
 * in the frames after, from the top. Returns a function that stops it.
 */
export function drawLazyBlocks(body: HTMLElement): () => void {
  const scroller = scrollerOf(body);
  draw(scroller, [...body.children], nearScreen(scroller, [...body.children]));
  let next = 0;
  let scrolled = -Infinity;
  let frame = 0;
  const onScroll = (): void => void (scrolled = performance.now());
  const stop = (): void => {
    cancelAnimationFrame(frame);
    scroller?.removeEventListener("scroll", onScroll);
    scroller?.removeEventListener(SCROLL_CLAIM_EVENT, onClaim, true);
    body.removeEventListener(FIND_OPEN_EVENT, drawAll);
  };
  function drawAll(): void {
    const blocks = [...body.children];
    draw(scroller, blocks, blocks.flatMap((el, i) => (drawn(el) ? [] : [i])));
    stop();
  }
  // A place put back is held while blocks are drawn: no need for all at once.
  function onClaim(e: Event): void {
    if (!(e as CustomEvent<ScrollClaim | null>).detail?.keepsPlace) drawAll();
  }
  scroller?.addEventListener("scroll", onScroll, { passive: true });
  // In the capture phase: the jump measures right after it claims the scroll.
  scroller?.addEventListener(SCROLL_CLAIM_EVENT, onClaim, true);
  body.addEventListener(FIND_OPEN_EVENT, drawAll);
  frame = requestAnimationFrame(function step(now) {
    const blocks = [...body.children];
    const at = nearScreen(scroller, blocks);
    const near = new Set(at);
    const batch = now - scrolled < SCROLL_QUIET_MS ? 0 : BATCH;
    for (let taken = 0; next < blocks.length && taken < batch; next++) {
      if (drawn(blocks[next]!) || near.has(next)) continue;
      at.push(next);
      taken++;
    }
    draw(scroller, blocks, at);
    if (next < blocks.length) frame = requestAnimationFrame(step);
    else stop();
  });
  return stop;
}

/** Before `scroller` scrolls to `top`: draws every block of its lazy bodies
 *  above that place and on the screen there, and the sections there of a
 *  document drawn by section. */
export function drawBlocksTo(scroller: HTMLElement, top: number): void {
  // A document drawn by section draws the sections there itself.
  drawTo(scroller, { top });
  const goal = top + scroller.clientHeight * (1 + NEAR_SCREENS);
  for (const body of scroller.querySelectorAll<HTMLElement>(`[${LAZY_ATTR}]`)) {
    const blocks = [...body.children];
    for (let i = 0; i < blocks.length; i += CHUNK) {
      const chunk = blocks.slice(i, i + CHUNK);
      for (const el of chunk) if (!drawn(el)) el.setAttribute(DRAWN_ATTR, "");
      const box = boxAt(chunk, chunk.length - 1);
      if (box && box.bottom - scroller.getBoundingClientRect().top + scroller.scrollTop >= goal) break;
    }
  }
}

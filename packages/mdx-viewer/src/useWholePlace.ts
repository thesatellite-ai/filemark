import { type RefObject, useLayoutEffect, useRef } from "react";
import { blockEndingBelow, SCROLL_CLAIM_EVENT, type ScrollClaim, type StorageAdapter } from "@filemark/core";
import { isAtPlace, isReadingPlace, keepReadingPlace, PLACE_HOLD_MS, PLACE_NOTE_MS, PLACE_WAIT_MS, placeStorageKey, places, spotOf, type ReadingPlace } from "./readingPlace";
import { frameOf, scrollerOf } from "./scroller";
import { findLine, type Spot, spotAt } from "./spot";

/** The line at the top of the screen. Only the block there is searched: a
 *  look into a block not laid out yet makes the browser lay it out. */
function spotNow(body: HTMLElement, scroller: HTMLElement): Spot | null {
  const frame = frameOf(scroller);
  const blocks = [...body.children];
  for (let i = blockEndingBelow(blocks, frame.top + 1); i < blocks.length; i++) {
    if (blocks[i]!.getBoundingClientRect().top >= frame.bottom) return null;
    const spot = spotAt(blocks[i]!, frame.top);
    if (spot) return spot;
  }
  return null;
}

/**
 * The reader's place in a document drawn whole (SectionedBody keeps its own):
 * noted by line when the scrolling stops and when the document goes, and put
 * back when the host puts back the scroll position it had then.
 * `placeKey` null: off.
 */
export function useWholePlace(ref: RefObject<HTMLElement | null>, placeKey: string | null, storage: StorageAdapter | undefined): void {
  // Read when used: a host may hand over a new object on each draw.
  const kept = useRef(storage);
  kept.current = storage;
  // A layout effect: its cleanup runs while the document is still in the page.
  useLayoutEffect(() => {
    const body = ref.current;
    const scroller = body && scrollerOf(body);
    if (!body || !scroller || !placeKey) return;
    let back: ReadingPlace | null = places.get(placeKey) ?? null;
    /** Until when the host may still put back the place (0: not waited for). */
    let waitUntil = performance.now() + PLACE_WAIT_MS;
    /** Counts the reader's own moves and the jumps. */
    let moves = 0;
    /** The position at the last scroll event: the one the host has saved. The
     *  page can have moved since (code coloured above it). */
    let savedTop = scroller.scrollTop;
    let timer = 0;
    let frame = 0;
    let live = true;

    const note = (): void => {
      if (!body.isConnected || scroller.clientHeight === 0) return;
      // The host has not put the page back yet (a document can be drawn twice
      // on the way back), or has, and the line is not: the old place holds.
      if (performance.now() < waitUntil && back && (scroller.scrollTop <= 0 || isAtPlace(scroller, back))) return;
      if (scroller.scrollTop <= 0) return places.has(placeKey) ? keepReadingPlace(placeKey, null, kept.current) : undefined;
      const spot = spotNow(body, scroller);
      if (spot) keepReadingPlace(placeKey, { top: savedTop, ...spot, at: spot }, kept.current);
    };

    const restore = (): void => {
      if (!waitUntil || !back) return;
      if (performance.now() > waitUntil) return void (waitUntil = 0);
      if (!isAtPlace(scroller, back)) return;
      waitUntil = 0;
      const spot = spotOf(back);
      let found = findLine([body], spot.line);
      if (!found) return;
      // Ends the host's pinning of the old scroll position.
      scroller.dispatchEvent(new CustomEvent<ScrollClaim>(SCROLL_CLAIM_EVENT, { detail: { keepsPlace: true } }));
      const mine = moves;
      const until = performance.now() + PLACE_HOLD_MS;
      // Held for a moment: code above is coloured and diagrams are drawn.
      const hold = (): void => {
        if (!live || moves !== mine) return;
        if (!found?.el.isConnected) found = findLine([body], spot.line);
        const off = found ? found.top() - frameOf(scroller).top - spot.offset : 0;
        if (Math.abs(off) >= 1) scroller.scrollTop += off;
        if (performance.now() < until) frame = requestAnimationFrame(hold);
      };
      hold();
    };

    const onMove = (e: Event): void => {
      // Keys scroll the page wherever the focus is; the rest must be on it.
      if (e.type !== "keydown" && !scroller.contains(e.target as Node)) return;
      moves++;
      waitUntil = 0;
    };
    const onScroll = (e: Event): void => {
      if ((e.target === document ? document.scrollingElement : e.target) !== scroller) return;
      savedTop = scroller.scrollTop;
      restore();
      clearTimeout(timer);
      timer = window.setTimeout(note, PLACE_NOTE_MS);
    };
    const inputs = ["wheel", "touchstart", "keydown", "pointerdown", SCROLL_CLAIM_EVENT] as const;
    for (const type of inputs) document.addEventListener(type, onMove, { passive: true, capture: true });
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    // The host puts the page back right after this; a page already at that
    // position gives no scroll event.
    frame = requestAnimationFrame(restore);
    // After a restart the place is in the host's storage.
    if (!back) {
      kept.current
        ?.get(placeStorageKey(placeKey))
        .then((v) => {
          if (!live || !waitUntil || !isReadingPlace(v)) return;
          back = v;
          restore();
        })
        .catch(() => {});
    }
    return () => {
      note();
      live = false;
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      for (const type of inputs) document.removeEventListener(type, onMove, { capture: true });
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [ref, placeKey]);
}

import type { StorageAdapter } from "@filemark/core";
import type { Spot } from "./spot";

/**
 * Where the reader was in a document, by block: its line, and how far below
 * the top of the screen it was. The host keeps the place as a scroll position
 * and puts it back when the document shows again (a tab switch, a restart).
 * That position points at another line as soon as anything above it gets
 * another height than it had: a box not drawn yet, code coloured since, a
 * diagram drawn since. So the block is put back where it was
 * (BIG_FILES.md, "Keeping the place"). `top` is the scroll position the host
 * saved with it, that of the last scroll event: only when the host put back
 * that very position is it this place.
 *
 * Used by SectionedBody (long documents) and useWholePlace (the others).
 */
export interface ReadingPlace extends Spot {
  top: number;
  /** The same place finer than a block (a table row, a line of code): what a
   *  piece of the text is laid out by when the block is longer than it. */
  at?: Spot;
}
/** The places of this window, by document. */
export const places = new Map<string, ReadingPlace>();
const PLACES_KEPT = 200;
/** Noted once the scrolling has stopped for this long, and on leaving. */
export const PLACE_NOTE_MS = 250;
/** How long a place put back is held while the page around it is drawn. */
export const PLACE_HOLD_MS = 1500;
/** How long a document that is drawn waits for the host to put back its place. */
export const PLACE_WAIT_MS = 3000;
export const placeStorageKey = (key: string): string => `${key}:reading-place`;

export const isSpot = (v: unknown): v is Spot => typeof v === "object" && v !== null && ["line", "offset"].every((k) => typeof (v as Record<string, unknown>)[k] === "number");
export const spotOf = (p: ReadingPlace): Spot => (isSpot(p.at) ? p.at : { line: p.line, offset: p.offset });
export const isReadingPlace = (v: unknown): v is ReadingPlace =>
  typeof v === "object" && v !== null && ["top", "line", "offset"].every((k) => typeof (v as Record<string, unknown>)[k] === "number");

export function keepReadingPlace(key: string, place: ReadingPlace | null, storage: StorageAdapter | undefined): void {
  places.delete(key);
  if (place) places.set(key, place);
  if (places.size > PLACES_KEPT) places.delete(places.keys().next().value!);
  void (place ? storage?.set(placeStorageKey(key), place) : storage?.delete(placeStorageKey(key)))?.catch(() => {});
}

/** Whether the page is where the host puts it for this place. A page still
 *  too short for the position stops at its end. */
export function isAtPlace(scroller: HTMLElement, place: ReadingPlace, top = scroller.scrollTop): boolean {
  const cut = top > 0 && top < place.top && top + scroller.clientHeight >= scroller.scrollHeight - 2;
  return cut || Math.abs(top - place.top) < 2;
}

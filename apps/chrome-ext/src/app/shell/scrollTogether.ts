import { SCROLL_CLAIM_EVENT } from "@filemark/core";
import type { PaneSide } from "../host";

/**
 * Scroll together: with two sides, the side the reader scrolls leads and the
 * other follows. Between headings both sides have, the follower keeps the same
 * share of the way from one heading to the next; with no such heading, the
 * same share of the whole document.
 *
 * Only the reader's own input (wheel, touch, keys, a press in the side) or a
 * jump they make (contents, go to heading, find, a link, Back and Forward: each
 * claims the scroll with SCROLL_CLAIM_EVENT) makes a side lead. So the
 * follower's scroll, a restored reading place or a new file never moves the
 * other side, and the two never chase each other.
 */

/** How long after the reader's last input a side's scroll still leads. */
const INPUT_MS = 1000;
const HEADINGS = "h1, h2, h3, h4, h5, h6";

interface Heading {
  key: string;
  top: number;
}

/** A side's headings, where they are in its scroll box, found again when the box changes. */
interface Marks {
  height: number;
  first: Element | null;
  list: Heading[];
  byKey: Map<string, number>;
}

const boxes: Partial<Record<PaneSide, HTMLElement>> = {};
const marks = new WeakMap<HTMLElement, Marks>();
let on = false;
let lead: PaneSide | null = null;
let leadAt = 0;
let frame = 0;
/** True while this code moves the follower, so its claim does not make it lead. */
let following = false;

/** Turns it on or off; the host keeps the choice with the two sides. */
export function setScrollTogether(next: boolean): void {
  on = next;
}

/** The scroll box of one side. Returns what undoes it. */
export function attachSide(side: PaneSide, box: HTMLElement): () => void {
  boxes[side] = box;
  const input = () => {
    if (following) return;
    lead = side;
    leadAt = performance.now();
  };
  const scrolled = () => {
    if (!on || lead !== side || performance.now() - leadAt > INPUT_MS) return;
    // A smooth jump goes on for a while: it leads until it stops.
    leadAt = performance.now();
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      follow(side);
    });
  };
  const events = ["wheel", "touchstart", "touchmove", "keydown", "pointerdown", SCROLL_CLAIM_EVENT] as const;
  for (const name of events) box.addEventListener(name, input, { passive: true });
  box.addEventListener("scroll", scrolled, { passive: true });
  return () => {
    for (const name of events) box.removeEventListener(name, input);
    box.removeEventListener("scroll", scrolled);
    if (boxes[side] === box) delete boxes[side];
  };
}

/** The side shows another file: its next scroll is that file's own place, not a lead. */
export function sideChangedFile(side: PaneSide): void {
  if (lead === side) lead = null;
}

function follow(from: PaneSide): void {
  const a = boxes[from];
  const b = boxes[from === "left" ? "right" : "left"];
  // A side hidden for lack of room has no height to follow with.
  if (!on || !a || !b || b.clientHeight === 0) return;
  const top = followerTop(a, b);
  if (Math.abs(b.scrollTop - top) < 1) return;
  // Stops the follower's own pinning of a restored place, which would pull it back.
  following = true;
  try {
    b.dispatchEvent(new Event(SCROLL_CLAIM_EVENT));
  } finally {
    following = false;
  }
  b.scrollTo({ top, behavior: "instant" });
}

/** Where the follower `b` goes for the leader `a`'s place. */
export function followerTop(a: HTMLElement, b: HTMLElement): number {
  const aMax = a.scrollHeight - a.clientHeight;
  const bMax = b.scrollHeight - b.clientHeight;
  if (aMax <= 0 || bMax <= 0) return 0;
  const top = a.scrollTop;
  const from = marksOf(a);
  const to = marksOf(b);
  const at = lastAtOrAbove(from.list, top);
  const start = at >= 0 ? from.list[at]! : null;
  const end = from.list[at + 1] ?? null;
  const toStart = start ? to.byKey.get(start.key) : 0;
  const toEnd = end ? to.byKey.get(end.key) : bMax;
  if (toStart === undefined || toEnd === undefined || (start === null && end === null)) {
    return (top / aMax) * bMax;
  }
  const fromStart = start?.top ?? 0;
  const fromEnd = end ? end.top : aMax;
  const share = fromEnd > fromStart ? (top - fromStart) / (fromEnd - fromStart) : 0;
  return Math.min(bMax, Math.max(0, toStart + share * (toEnd - toStart)));
}

/** The last heading at or above `top`, or -1. */
function lastAtOrAbove(list: Heading[], top: number): number {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.top <= top + 1) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The box's headings, read again only when its height or document changed. */
function marksOf(box: HTMLElement): Marks {
  const known = marks.get(box);
  const first = box.querySelector(HEADINGS);
  if (known && known.height === box.scrollHeight && known.first === first) return known;
  const origin = box.getBoundingClientRect().top - box.scrollTop;
  const list: Heading[] = [];
  const byKey = new Map<string, number>();
  const seen = new Map<string, number>();
  for (const el of box.querySelectorAll<HTMLElement>(HEADINGS)) {
    // One inside a folded section has no place to line up with.
    if (el.getClientRects().length === 0) continue;
    // By its words, which every view of the file shares (ids differ per view).
    // The same heading twice is told apart by its count, as each side counts it.
    const name = (el.textContent ?? "").trim().toLowerCase() || el.id;
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    const key = `${name}#${count}`;
    const top = el.getBoundingClientRect().top - origin;
    list.push({ key, top });
    if (!byKey.has(key)) byKey.set(key, top);
  }
  list.sort((x, y) => x.top - y.top);
  const next = { height: box.scrollHeight, first, list, byKey };
  marks.set(box, next);
  return next;
}

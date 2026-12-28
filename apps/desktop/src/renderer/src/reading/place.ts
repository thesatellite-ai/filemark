import { frontmatterLineOffset } from "@filemark/mdx";
import { buildSourceDiff } from "@/app/revision/diff/source";
import { useShownSources } from "@/app/shownSources";
import { pageOf, shownPages, type ShownPage } from "./page";

/**
 * The reading place. When the page changes under the reader (a live reload,
 * an image or a diagram that loads late, a fold above), the line at the top
 * of the box stays where it is. After a live reload the blocks that changed
 * are marked for a moment. Each box (one per pane) keeps its own place.
 */

/** The block at the top of the box, and how far below the top it was. */
interface Anchor {
  fileId: string;
  el: Element;
  /** Its source line and text, to find it again when it was drawn anew. */
  line: string;
  text: string;
  offset: number;
  /** The box's scroll position then. Moved since, by the reader or a jump
   *  (find, a link): the place is wherever that left it. */
  top: number;
}

const LINE = "[data-line]";
/** Places below the top of the box that are tried for a block; the first one
 *  may fall in the gap between two blocks. */
const PROBES_PX = [2, 12, 24, 40, 64];
/** Text kept to find a block again. */
const TEXT_KEPT = 120;
/** How long a change stays marked; matches reading.css. */
const MARK_MS = 2400;
const CHANGED = "data-fm-changed";
/** Larger files are not compared line by line: the mark is not worth the time. */
const MAX_COMPARED = 400_000;

const anchors = new Map<HTMLElement, Anchor>();

/** How many boxes have a remembered place; for the tests. */
export const placesKept = (): number => anchors.size;

function blockAt(scroller: HTMLElement): Element | null {
  const box = scroller.getBoundingClientRect();
  const x = box.left + Math.min(box.width / 2, 160);
  for (const dy of PROBES_PX) {
    const hit = document.elementFromPoint(x, box.top + dy)?.closest(LINE);
    if (hit && scroller.contains(hit)) return hit;
  }
  return null;
}

/** Remembers the block at the top of the box. */
function note(scroller: HTMLElement): void {
  const page = pageOf(scroller);
  const el = page && blockAt(scroller);
  if (!page || !el) return void anchors.delete(scroller);
  anchors.set(scroller, {
    fileId: page.fileId,
    el,
    line: el.getAttribute("data-line")!,
    text: (el.textContent ?? "").slice(0, TEXT_KEPT),
    offset: el.getBoundingClientRect().top - page.scroller.getBoundingClientRect().top,
    top: page.scroller.scrollTop,
  });
}

/** The remembered block in the page as it is now: the same element if it
 *  still holds the same text at the same line (React reuses elements by
 *  position, so after a reload it may hold the block above), else the block
 *  with the same text nearest to the old line, else the one at that line. */
function findAgain(root: Element, a: Anchor): Element | null {
  const same = (el: Element) => el.tagName === a.el.tagName && (el.textContent ?? "").startsWith(a.text);
  if (a.el.isConnected && root.contains(a.el) && a.el.getAttribute("data-line") === a.line && same(a.el)) return a.el;
  const all = [...root.querySelectorAll(LINE)];
  const away = (el: Element) => Math.abs(Number(el.getAttribute("data-line")) - Number(a.line));
  let best: Element | null = null;
  for (const el of all) if (same(el) && (!best || away(el) < away(best))) best = el;
  return best ?? all.find((el) => el.getAttribute("data-line") === a.line) ?? null;
}

/** Finding the block at the top costs a hit test of the whole page, so it is
 *  done once the page and the scrolling are still, not on every frame or
 *  change. A page moved since the last note has no place to keep until then:
 *  the reader (or a jump) put it where it is. */
const STILL_MS = 120;
const still = new Map<HTMLElement, number>();
export function noteSoon(scroller: HTMLElement): void {
  clearTimeout(still.get(scroller));
  still.set(scroller, window.setTimeout(() => (still.delete(scroller), note(scroller)), STILL_MS));
}

/** Puts the remembered block of these pages back where it was. */
export function keepPlace(pages: ShownPage[]): void {
  // Boxes that are gone (a pane closed) forget their place, and so do boxes
  // that show no document any more (its last tab closed): the remembered
  // block would keep the whole closed document in memory (BIG_FILES.md,
  // "Memory with many tabs").
  for (const box of anchors.keys()) if (!box.isConnected || !pageOf(box)) anchors.delete(box);
  for (const page of pages) keepPlaceIn(page);
}

function keepPlaceIn(page: ShownPage): void {
  const anchor = anchors.get(page.scroller);
  if (!anchor || anchor.fileId !== page.fileId || page.scroller.scrollTop !== anchor.top) {
    anchors.delete(page.scroller);
    return noteSoon(page.scroller);
  }
  const el = findAgain(page.scroller, anchor);
  if (!el) return;
  const moved = el.getBoundingClientRect().top - page.scroller.getBoundingClientRect().top - anchor.offset;
  if (Math.abs(moved) >= 1) page.scroller.scrollTop += moved;
  anchors.set(page.scroller, { ...anchor, el, top: page.scroller.scrollTop });
}

/** Source lines of `after` that are new or changed, from 1. A removed line
 *  marks the line that now stands in its place. */
export function changedLines(before: string, after: string): number[] {
  const lines = new Set<number>();
  let lastNew = 0;
  for (const row of buildSourceDiff(before, after).unified) {
    if (row.type === "del") lines.add(lastNew + 1);
    else lastNew = row.newNo!;
    if (row.type === "add") lines.add(row.newNo!);
  }
  return [...lines].sort((a, b) => a - b);
}

/** Marks the smallest drawn blocks that hold a changed line, in every pane
 *  that shows the file. */
function markChanges(fileId: string, text: string, lines: number[]): void {
  for (const page of shownPages()) if (page.fileId === fileId) markChangesIn(page, text, lines);
}

function markChangesIn(page: ShownPage, text: string, lines: number[]): void {
  if (!page.body || !lines.length) return;
  const shift = frontmatterLineOffset(text);
  const wanted = new Set(lines.map((l) => l - shift));
  const hits = [...page.body.querySelectorAll<HTMLElement>(LINE)].filter((el) => {
    const start = Number(el.dataset.line);
    const end = Number(el.dataset.lineEnd ?? start);
    for (let l = start; l <= end; l++) if (wanted.has(l)) return true;
    return false;
  });
  const smallest = hits.filter((el) => !hits.some((other) => other !== el && el.contains(other)));
  for (const el of smallest) el.setAttribute(CHANGED, "");
  setTimeout(() => smallest.forEach((el) => el.removeAttribute(CHANGED)), MARK_MS);
}

/** Each viewer publishes the text after it drew it. A file shown on both
 *  sides is drawn anew by each viewer in turn, so its changes are marked once
 *  every viewer that shows it has drawn the same new text: marking earlier
 *  would mark the old page of the slower one. */
const waiting = new Map<string, string>();

function watchReloads(): void {
  useShownSources.subscribe((now, before) => {
    for (const [viewer, shown] of Object.entries(now.byViewer)) {
      const old = before.byViewer[viewer];
      if (old?.fileId === shown.fileId && old.text !== shown.text && !waiting.has(shown.fileId)) waiting.set(shown.fileId, old.text);
    }
    for (const [fileId, oldText] of waiting) {
      const texts = new Set(Object.values(now.byViewer).filter((s) => s.fileId === fileId).map((s) => s.text));
      if (texts.size > 1) continue;
      waiting.delete(fileId);
      const [text] = texts;
      if (text === undefined || !oldText || oldText.length + text.length > MAX_COMPARED) continue;
      markChanges(fileId, text, changedLines(oldText, text));
    }
  });
}

/** The scroll listener is shared with the reading mark; see index.ts. */
export function keepReadingPlace(): void {
  watchReloads();
}

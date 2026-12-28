/**
 * Where the shown document is on the page. The reading features work on the
 * drawn page, so the shared viewer needs no change for them: the viewer marks
 * its document with the file it belongs to (`data-fv-file`).
 */
import { topBlocks } from "@filemark/core";

export interface ShownPage {
  /** The box that scrolls the document. */
  scroller: HTMLElement;
  /** The drawn document inside it, marked with its file. */
  root: HTMLElement;
  fileId: string;
  /** The rendered text, in the rendered and GitHub views. Null in the raw
   *  view and for data files. */
  body: HTMLElement | null;
}

/** The active pane's box. With two documents side by side, the other one's
 *  box is marked as a pane instead. */
const SCROLLER = "[data-fv-viewer-scroll]";
const ANY_SCROLLER = `${SCROLLER}, [data-fv-pane-scroll]`;

function pageIn(scroller: HTMLElement | null): ShownPage | null {
  const root = scroller?.querySelector<HTMLElement>(":scope > [data-fv-file]");
  if (!scroller || !root) return null;
  return { scroller, root, fileId: root.dataset.fvFile!, body: root.querySelector<HTMLElement>(".fv-mdx-body, .markdown-body") };
}

/** The document of the active pane: commands and the contents list act on it. */
export const shownPage = (): ShownPage | null => pageIn(document.querySelector<HTMLElement>(SCROLLER));

/** Every shown document, one per pane. */
export const shownPages = (): ShownPage[] =>
  [...document.querySelectorAll<HTMLElement>(ANY_SCROLLER)].map(pageIn).filter((page) => page !== null);

/**
 * The document boxes these changes were in, or that they added. Changes
 * elsewhere (the palette, tooltips, the tab strip, the breadcrumbs) touch no
 * box, so watchers of the documents can skip them cheaply.
 */
export function boxesTouched(records: MutationRecord[]): HTMLElement[] {
  const boxes = new Set<HTMLElement>();
  for (const record of records) {
    const target = record.target instanceof Element ? record.target : record.target.parentElement;
    const box = target?.closest<HTMLElement>(ANY_SCROLLER);
    if (box) boxes.add(box);
    else
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        if (node.matches(ANY_SCROLLER)) boxes.add(node as HTMLElement);
        else node.querySelectorAll<HTMLElement>(ANY_SCROLLER).forEach((el) => boxes.add(el));
      }
  }
  return [...boxes];
}

/** The document a node is in, or the one a box scrolls. */
export function pageOf(node: Node): ShownPage | null {
  const el = node instanceof Element ? node : node.parentElement;
  return pageIn(el?.closest<HTMLElement>(ANY_SCROLLER) ?? null);
}

/** h1 to h6 at the top level of the text: they start the sections. */
export function headingLevel(el: Element): number {
  return /^H[1-6]$/.test(el.tagName) ? Number(el.tagName[1]) : 0;
}

/** A section's name that lasts across reloads: the heading's link name. */
export function headingKey(heading: Element): string {
  return heading.id || (heading.textContent ?? "").trim();
}

/** Drawn on screen: folded text has no boxes. */
export const isDrawn = (el: Element): boolean => el.getClientRects().length > 0;

/**
 * The section being read: the last heading at or above the top of the box,
 * else the first one below it. Scrolled to the very end: the last heading in
 * sight.
 */
export function readingHeading(page: ShownPage): HTMLElement | null {
  const at = readingIndex(page);
  return at < 0 ? null : drawnHeadings(page.body!)[at]!;
}

/** The section being read, with the sections it is part of, outermost first. */
export function readingPath(page: ShownPage): HTMLElement[] {
  const at = readingIndex(page);
  if (at < 0) return [];
  const list = drawnHeadings(page.body!);
  const path = [list[at]!];
  for (let i = at - 1; i >= 0 && headingLevel(path[0]!) > 1; i--) {
    if (headingLevel(list[i]!) < headingLevel(path[0]!)) path.unshift(list[i]!);
  }
  return path;
}

/** Index in the drawn headings, or -1 when there are none. */
function readingIndex(page: ShownPage): number {
  if (!page.body) return -1;
  const box = page.scroller;
  // At the very end the last headings can never reach the top: the last one
  // in sight is the one being read.
  const atEnd = box.scrollTop > 0 && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
  const rect = box.getBoundingClientRect();
  const top = atEnd ? rect.bottom - 1 : rect.top + READING_LINE_PX;
  const list = drawnHeadings(page.body);
  if (!list.length) return -1;
  // They are in page order, so a binary search finds the last one reached.
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid]!.getBoundingClientRect().top > top) high = mid;
    else low = mid + 1;
  }
  return Math.max(0, low - 1);
}

/** The drawn top-level headings of each document, kept until a page or its
 *  folds change: the reading mark asks for them on every scrolled frame. */
const headings = new WeakMap<HTMLElement, HTMLElement[]>();

function drawnHeadings(body: HTMLElement): HTMLElement[] {
  let list = headings.get(body);
  if (!list) {
    list = topBlocks(body).filter((el): el is HTMLElement => headingLevel(el) > 0 && isDrawn(el));
    headings.set(body, list);
  }
  return list;
}

/** Called after any change to a document or its folds. */
export function forgetHeadings(body: HTMLElement): void {
  headings.delete(body);
}

/** A heading this far below the top of the box counts as reached, as it does
 *  when a contents link has just put it there. */
const READING_LINE_PX = 60;

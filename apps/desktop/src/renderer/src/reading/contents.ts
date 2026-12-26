import { frontmatterLineOffset } from "@filemark/mdx";
import { create } from "zustand";
import { sourceOf } from "@/app/shownSources";
import { headingLevel, readingPath, type ShownPage } from "./page";

/**
 * The contents list marks the section being read: the last heading at or
 * above the top of the box, also while scrolling up through a long section
 * and when headings are folded away. The mark is our own attribute, so the
 * viewer's own guess (reading.css hides it) never fights with it.
 */

const READING = "data-fm-reading";

export interface HeadingInfo {
  /** The heading's link name; empty when it has none. */
  id: string;
  text: string;
  /** Line in the file, front matter counted. Null when not known. */
  line: number | null;
  level: number;
}

export interface ReadingHeading extends HeadingInfo {
  fileId: string;
  /** The sections it is part of, outermost first. */
  parents: HeadingInfo[];
}

/**
 * The section being read, per document box (the element that scrolls it), so
 * two documents side by side each keep their own. Read it with
 * `useReadingHeading((s) => s.byBox.get(box))`. Set from the same mark as the
 * contents list, so it costs no scroll listener of its own.
 */
export const useReadingHeading = create<{ byBox: Map<HTMLElement, ReadingHeading> }>(() => ({ byBox: new Map() }));

/** Notes the section being read in these documents, and marks it in each
 *  one's own contents list. */
export function markReadingHeading(pages: ShownPage[]): void {
  for (const page of pages) {
    const path = readingPath(page);
    noteReading(page, path);
    markContents(page, path.at(-1)?.id);
  }
}

/** Per contents list: its links by heading id, and the one marked now. A long
 *  document has thousands of links, so they are listed once, not on every
 *  scroll update. */
interface ContentsLinks {
  byId: Map<string, HTMLAnchorElement>;
  marked: HTMLAnchorElement | null;
}
const contents = new WeakMap<HTMLElement, ContentsLinks>();

/** Lists the links again (the list was drawn again or grew) and drops marks
 *  left on links that are no longer the marked one. */
function listLinks(toc: HTMLElement): ContentsLinks {
  const byId = new Map<string, HTMLAnchorElement>();
  for (const link of toc.querySelectorAll<HTMLAnchorElement>("a[href^='#']")) {
    const id = decodeURIComponent(link.hash.slice(1));
    if (!byId.has(id)) byId.set(id, link);
  }
  const listed = { byId, marked: null };
  contents.set(toc, listed);
  return listed;
}

/** A link still belongs to this list and still points at that heading. */
function stillFor(toc: HTMLElement, link: HTMLAnchorElement | undefined, id: string): link is HTMLAnchorElement {
  return !!link && toc.contains(link) && decodeURIComponent(link.hash.slice(1)) === id;
}

function markContents(page: ShownPage, id: string | undefined): void {
  const toc = page.scroller.querySelector<HTMLElement>(".fv-toc");
  if (!toc) return;
  let listed = contents.get(toc) ?? listLinks(toc);
  const marked = listed.marked;
  // Same heading as last time, and its mark is still there: nothing to do.
  if (id === undefined ? !marked : stillFor(toc, marked ?? undefined, id) && marked!.hasAttribute(READING)) return;
  let link = id === undefined ? undefined : listed.byId.get(id);
  if (id !== undefined && !stillFor(toc, link, id)) {
    listed = listLinks(toc);
    link = listed.byId.get(id);
  }
  for (const old of toc.querySelectorAll(`[${READING}]`)) if (old !== link) old.removeAttribute(READING);
  link?.setAttribute(READING, "");
  listed.marked = link ?? null;
  if (link) keepInSight(toc, link);
}

/** Updates the store only when the section changed, so readers redraw only then. */
function noteReading(page: ShownPage, path: HTMLElement[]): void {
  const { byBox } = useReadingHeading.getState();
  const old = byBox.get(page.scroller);
  const shift = frontmatterLineOffset(sourceOf(page.fileId) ?? "");
  const info = (el: HTMLElement): HeadingInfo => ({
    id: el.id,
    text: (el.textContent ?? "").trim(),
    line: el.dataset.line ? Number(el.dataset.line) + shift : null,
    level: headingLevel(el),
  });
  const next = path.length ? { ...info(path.at(-1)!), fileId: page.fileId, parents: path.slice(0, -1).map(info) } : undefined;
  if (JSON.stringify(old) === JSON.stringify(next)) return;
  const map = new Map([...byBox].filter(([box]) => box.isConnected));
  if (next) map.set(page.scroller, next);
  else map.delete(page.scroller);
  useReadingHeading.setState({ byBox: map });
}

/** The list scrolls on its own when it is longer than the window. Only the
 *  list moves, never the document. */
function keepInSight(list: HTMLElement, link: HTMLElement): void {
  const box = list.getBoundingClientRect();
  const at = link.getBoundingClientRect();
  if (at.top < box.top) list.scrollTop -= box.top - at.top;
  else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom;
}

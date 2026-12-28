import { FIND_ROWS_ATTR, FIND_ROWS_EVENT, type FindRowsDetail } from "@filemark/core";

/** Not part of the document's text: controls, hidden copies (KaTeX keeps its
 *  formula twice), the contents list, and anything a viewer marks. */
/** On each block a folded heading hides (reading/folds.ts): found, not drawn. */
export const FOLD_HIDDEN = "data-fm-fold-hidden";

const SKIP = "button, input, textarea, select, script, style, noscript, template, nav, title, desc, [aria-hidden='true'], [data-fv-find-skip], .katex-mathml";

/** Elements that flow inside a line. Any other element starts a new line, so a
 *  match can run across bold text or a link but never from one cell or
 *  paragraph into the next. */
const INLINE = new Set([
  "A", "ABBR", "B", "BDI", "BDO", "CITE", "CODE", "DATA", "DEL", "DFN", "EM", "FONT", "I", "INS", "KBD", "LABEL", "MARK", "Q", "S",
  "SAMP", "SMALL", "SPAN", "STRONG", "SUB", "SUP", "TIME", "U", "VAR", "WBR", "tspan", "textPath", "a",
]);

/** A table that draws only the rows in view: its rows are counted from its
 *  data, and the rows it shows are only painted. */
export interface RowTable {
  detail: FindRowsDetail;
  /** Where its lines are in the text, and the row each line (cell) is in. */
  start: number;
  end: number;
  cellStarts: number[];
  cellRows: number[];
}

/**
 * The text of the page as the matcher sees it: one string, lines split by \n,
 * and for every piece where it came from.
 */
export interface PageText {
  text: string;
  nodes: Text[];
  /** Where each node's text starts. Rising. */
  starts: number[];
  /** Inside a row table: painted, not counted. */
  paintOnly: boolean[];
  tables: RowTable[];
}

export function collectText(root: Element): PageText {
  const parts: string[] = [];
  const page: PageText = { text: "", nodes: [], starts: [], paintOnly: [], tables: [] };
  let length = 0;
  let lastBlock: Element | null = null;
  let lineBreak = false;
  const add = (text: string): void => {
    parts.push(text);
    length += text.length;
  };
  const newLine = (): void => {
    if (length > 0) add("\n");
  };

  const visit = (parent: Element, block: Element, folded: boolean, paint: boolean): void => {
    // In a closed <details>, all but its summary are folded: not drawn, but found.
    const closed = parent instanceof HTMLDetailsElement && !parent.open;
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = (child as Text).data;
        if (!text) continue;
        if (block !== lastBlock || lineBreak) newLine();
        lastBlock = block;
        lineBreak = false;
        page.nodes.push(child as Text);
        page.starts.push(length);
        page.paintOnly.push(paint);
        add(text);
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const el = child as Element;
      if (el.tagName === "BR") {
        lineBreak = true;
        continue;
      }
      if (el.matches(SKIP)) continue;
      const inFold = folded || (closed && el.tagName !== "SUMMARY") || el.hasAttribute(FOLD_HIDDEN);
      // A `display: contents` box (a long document's sections) has no box of
      // its own, so checkVisibility calls it hidden; its children have boxes.
      if (!inFold && !el.checkVisibility() && getComputedStyle(el).display !== "contents") continue;
      if (!paint && el.hasAttribute(FIND_ROWS_ATTR) && addRows(el)) {
        visit(el, el, inFold, true);
        continue;
      }
      visit(el, INLINE.has(el.tagName) ? block : el, inFold, paint);
    }
  };

  /** A table's rows from its data, one line per cell. */
  const addRows = (el: Element): boolean => {
    const detail: FindRowsDetail = {};
    el.dispatchEvent(new CustomEvent(FIND_ROWS_EVENT, { detail }));
    if (!detail.rows) return false;
    const table: RowTable = { detail, start: length, end: length, cellStarts: [], cellRows: [] };
    detail.rows.forEach((cells, row) => {
      for (const cell of cells) {
        newLine();
        table.cellStarts.push(length);
        table.cellRows.push(row);
        add(cell.replace(/\n/g, " "));
      }
    });
    table.end = length;
    page.tables.push(table);
    lastBlock = null;
    return true;
  };

  visit(root, root, false, false);
  page.text = parts.join("");
  return page;
}

/** Index of the last item that is <= value, or -1. */
export function lastAtOrBefore(sorted: ArrayLike<number>, value: number): number {
  let lo = 0;
  let hi = sorted.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid]! <= value) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The node holding this text offset, or -1 when it is in a row table. */
export function nodeAt(page: PageText, offset: number): number {
  const i = lastAtOrBefore(page.starts, offset);
  return i >= 0 && offset < page.starts[i]! + page.nodes[i]!.data.length ? i : -1;
}

/**
 * A fixed range: unlike a live Range, the page does not update it on every
 * change, which with thousands of matches made each change of the page slow.
 * The search runs again after a change anyway.
 */
export function rangeOf(page: PageText, start: number, end: number): StaticRange | null {
  const a = nodeAt(page, start);
  const b = nodeAt(page, end - 1);
  if (a < 0 || b < 0) return null;
  return new StaticRange({ startContainer: page.nodes[a]!, startOffset: start - page.starts[a]!, endContainer: page.nodes[b]!, endOffset: end - page.starts[b]! });
}

/** A live Range of the same text, for its place on screen or the selection. */
export function liveRange(r: AbstractRange): Range | null {
  try {
    const range = document.createRange();
    range.setStart(r.startContainer, r.startOffset);
    range.setEnd(r.endContainer, r.endOffset);
    return range;
  } catch {
    // The text changed since: no such place any more.
    return null;
  }
}

const scratch = typeof document === "undefined" ? null : document.createRange();
const NO_BOX = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;

/** Where a range is on screen, without making a new live Range each time. */
export function boxOf(r: AbstractRange): DOMRect {
  if (!scratch) return NO_BOX;
  try {
    scratch.setStart(r.startContainer, r.startOffset);
    scratch.setEnd(r.endContainer, r.endOffset);
    return scratch.getBoundingClientRect();
  } catch {
    return NO_BOX;
  } finally {
    // Back to nothing, so the page has no live range to keep up to date.
    scratch.setStart(document, 0);
    scratch.collapse(true);
  }
}

export function tableAt(page: PageText, offset: number): RowTable | undefined {
  return page.tables.find((t) => offset >= t.start && offset < t.end);
}

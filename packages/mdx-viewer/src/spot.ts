/**
 * A place in a document by line: which line is at the top of the screen, and
 * where a line is. Works on the document (`data-line` marks) and on a piece of
 * it shown while it is read (PIECE_LINE_ATTR), so a place taken from one can
 * be found in the other.
 *
 * Finer than a block: in a table it is a row, in a code block a line of code.
 * A block can be longer than many screens, and its top says little about what
 * is on the screen then.
 */

export interface Spot {
  /** The line, counted as the page's `data-line` marks. */
  line: number;
  /** Its top, from the top of the screen. */
  offset: number;
}

const DOCUMENT_LINE = "data-line";

/** Marked elements in order, `root` itself first when it is one. Not table
 *  cells: those of one row are side by side. */
const marksIn = (root: ParentNode, attr: string): HTMLElement[] => [
  ...(root instanceof HTMLElement && root.hasAttribute(attr) ? [root] : []),
  ...root.querySelectorAll<HTMLElement>(`[${attr}]:not(td):not(th)`),
];

/** False inside a closed tab or a folded part: such a block has no place. */
const shown = (el: Element): boolean => el.getClientRects().length > 0;

/** The first index of a list ordered by `past` that is past it. */
function firstPast(length: number, past: (i: number) => boolean): number {
  let lo = 0;
  let hi = length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (past(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** The lines of a code block: how many, and where each is. Null for other blocks. */
function codeLines(el: HTMLElement): { count: number; top(i: number): number } | null {
  if (!el.classList.contains("fv-code-block")) return null;
  const rows = el.querySelectorAll<HTMLElement>(".fv-code-shiki .line");
  if (rows.length) return { count: rows.length, top: (i) => rows[i]!.getBoundingClientRect().top };
  // Not coloured yet: plain text, its lines found by their characters.
  const text = el.querySelector(".fv-code-plain code")?.firstChild;
  if (!(text instanceof Text) || !text.length) return null;
  const starts = [0];
  for (let at = text.data.indexOf("\n"); at !== -1 && at + 1 < text.length; at = text.data.indexOf("\n", at + 1)) starts.push(at + 1);
  const range = document.createRange();
  return {
    count: starts.length,
    top: (i) => {
      range.setStart(text, starts[i]!);
      range.setEnd(text, Math.min(text.length, starts[i]! + 1));
      return range.getBoundingClientRect().top;
    },
  };
}

/** The document's line of a code block's first line of code. */
function firstCodeLine(el: HTMLElement, attr: string, count: number): number {
  const start = Number(el.getAttribute(attr));
  const end = Number(el.getAttribute(`${attr}-end`) ?? start);
  // A block without a fence starts with its code.
  return end - start + 1 > count ? start + 1 : start;
}

/** A line found in the page. */
export interface Found {
  el: HTMLElement;
  /** Its top on the window, now. */
  top(): number;
}

/** Finds a line: its line of code, or the last block that starts at or before
 *  it. Null when all of them start after it. */
export function findLine(roots: readonly ParentNode[], line: number, attr = DOCUMENT_LINE): Found | null {
  let best: HTMLElement | null = null;
  let at = -1;
  for (const root of roots) {
    for (const el of marksIn(root, attr)) {
      const n = Number(el.getAttribute(attr));
      if (n <= line && n >= at) {
        best = el;
        at = n;
      }
    }
  }
  if (!best) return null;
  while (!shown(best)) {
    const outer: HTMLElement | null | undefined = best.parentElement?.closest<HTMLElement>(`[${attr}]`);
    if (!outer) break;
    best = outer;
  }
  const el = best;
  const top = (): number => {
    // Asked anew each time: the colours of a code block replace its lines.
    const code = line > at ? codeLines(el) : null;
    const i = code ? line - firstCodeLine(el, attr, code.count) : -1;
    return code && i >= 0 ? code.top(Math.min(i, code.count - 1)) : el.getBoundingClientRect().top;
  };
  return { el, top };
}

/** The spot at height `y` of the window (the top of the screen), in `root`. */
export function spotAt(root: ParentNode, y: number, attr = DOCUMENT_LINE): Spot | null {
  const marks = marksIn(root, attr);
  const next = firstPast(marks.length, (i) => {
    // A block with no place goes with the next one that has one.
    while (i < marks.length && !shown(marks[i]!)) i++;
    return i === marks.length || marks[i]!.getBoundingClientRect().top > y + 1;
  });
  // The innermost block that reaches over the top of the screen, else the
  // first one below it.
  let el: HTMLElement | null | undefined = marks[next - 1];
  while (el && el.getBoundingClientRect().bottom <= y + 1) {
    el = el.parentElement?.closest<HTMLElement>(`[${attr}]`);
    if (el && !marks.includes(el)) el = null;
  }
  el ??= marks.slice(next).find(shown);
  if (!el) return null;
  let line = Number(el.getAttribute(attr));
  if (!Number.isFinite(line)) return null;
  const code = codeLines(el);
  if (code) {
    const i = firstPast(code.count, (k) => code.top(k) > y + 1) - 1;
    if (i >= 0) line = firstCodeLine(el, attr, code.count) + i;
  }
  // Measured as findLine will measure it: blocks that start at the same line
  // (a quote and its first paragraph) have tops of their own.
  const found = findLine([root], line, attr);
  return found && { line, offset: found.top() - y };
}

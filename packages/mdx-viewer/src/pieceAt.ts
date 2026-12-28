/**
 * Cuts a small piece of a long document around one line, to show while the
 * whole of it is still read (UnreadRest.tsx).
 *
 * The piece is read on its own, so where it starts matters: a start inside a
 * code fence would draw code as headings and lists, a start inside a table
 * would draw its rows as text. The cut follows firstPart: at the start of a
 * line, outside a fence, at a heading when one is in reach. When the block
 * around the line is itself longer than the piece, the lines it needs to be
 * read right (the fence's opening line, a table's two head lines) are put in
 * front. Every line of the piece still knows its line in the document.
 *
 * Lines here count from 0; the page's line marks count from 1.
 */

/** Characters taken above the line asked for, and below it. */
export const PIECE_BEFORE = 4_000;
export const PIECE_AFTER = 12_000;
/** A piece is never longer than this, whatever one line holds. */
export const PIECE_MAX = 30_000;

/** Where the lines and the code fences of a text are. */
export interface LineIndex {
  text: string;
  /** Start of each line. */
  starts: number[];
  /** Fences in order: the line that opens each and the one that closes it
   *  (the last line of the text when none does). */
  fences: [open: number, close: number][];
}

export interface Piece {
  /** What to read. */
  text: string;
  /** The lines it covers: `from` up to, not including, `to`. */
  from: number;
  to: number;
  /** Lines of the document put in front, so the rest is read right. */
  head: number[];
}

const HEADING = /^#{1,6}\s/;
const LIST_ITEM = /^(?:[-*+]|\d{1,9}[.)])\s/;
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const BACKTICK = 96;
const TILDE = 126;
const SPACE = 32;

/** Reads where the lines and fences are, in one pass. Only lines that can be
 *  a fence are looked at more closely, so 10 MB takes a moment only. */
export function indexLines(text: string): LineIndex {
  const starts: number[] = [];
  const fences: [number, number][] = [];
  let open: { line: number; char: number; length: number } | null = null;
  for (let at = 0, line = 0; at <= text.length; line++) {
    starts.push(at);
    const newline = text.indexOf("\n", at);
    const end = newline === -1 ? text.length : newline;
    let i = at;
    while (i < end && i < at + 3 && text.charCodeAt(i) === SPACE) i++;
    const char = text.charCodeAt(i);
    if (i < end && (char === BACKTICK || char === TILDE)) {
      let j = i;
      while (j < end && text.charCodeAt(j) === char) j++;
      const length = j - i;
      const after = text.slice(j, end);
      if (open) {
        if (char === open.char && length >= open.length && !after.trim()) {
          fences.push([open.line, line]);
          open = null;
        }
      } else if (length >= 3 && !(char === BACKTICK && after.includes("`"))) open = { line, char, length };
    }
    if (newline === -1) break;
    at = newline + 1;
  }
  if (open) fences.push([open.line, starts.length - 1]);
  return { text, starts, fences };
}

/** The last entry of an ordered list that is not past `value`. */
function lastUpTo<T>(list: readonly T[], value: number, of: (item: T) => number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (of(list[mid]!) <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** The line that holds this character. */
export const lineAtChar = (ix: LineIndex, at: number): number => Math.max(0, lastUpTo(ix.starts, at, (s) => s));

/** The fence this line is in, its closing line included, its opening line not. */
function fenceAround(ix: LineIndex, line: number): [number, number] | null {
  const f = ix.fences[lastUpTo(ix.fences, line - 1, (x) => x[0])];
  return f && line <= f[1] ? f : null;
}

/** A line's text, without its end. */
function lineText(ix: LineIndex, line: number): string {
  const next = ix.starts[line + 1];
  return ix.text.slice(ix.starts[line]!, next === undefined ? ix.text.length : next - 1).replace(/\r$/, "");
}

const blank = (s: string): boolean => s.trim() === "";
const indentOf = (s: string): number => s.length - s.trimStart().length;

/** The start of a piece at `lo`, inside a long code block or table that
 *  opened above it: its opening lines go in front. Null in other blocks. */
function insideAt(ix: LineIndex, lo: number): { from: number; head: number[] } | null {
  const fence = fenceAround(ix, lo);
  // Its closing line alone would open a new one.
  if (fence) return lo < fence[1] ? { from: lo, head: [fence[0]] } : null;
  if (!lineText(ix, lo).includes("|")) return null;
  let top = lo;
  while (top > 0 && !blank(lineText(ix, top - 1))) top--;
  return top + 1 < lo && TABLE_RULE.test(lineText(ix, top + 1)) ? { from: lo, head: [top, top + 1] } : null;
}

/** Where a piece that should reach up to line `lo` starts, and what goes in
 *  front of it. */
function startOf(ix: LineIndex, line: number, lo: number): { from: number; head: number[]; indent: number } {
  const fence = fenceAround(ix, line);
  // Deep in a long fence: its lines are code only below its opening line.
  if (fence && fence[0] < lo) return { from: Math.max(lo, fence[0] + 1), head: [fence[0]], indent: 0 };
  const last = fence ? fence[0] : line;
  let heading = -1;
  let block = -1;
  let item = -1;
  let inner = -1;
  let before = lo > 0 ? lineText(ix, lo - 1) : "";
  for (let i = lo; i <= last; i++) {
    const text = lineText(ix, i);
    if (!fenceAround(ix, i)) {
      if (heading < 0 && HEADING.test(text)) heading = i;
      if (item < 0 && LIST_ITEM.test(text)) item = i;
      if (blank(before) && !blank(text)) {
        if (indentOf(text) === 0) {
          if (block < 0) block = i;
        } else if (inner < 0) inner = i;
      }
    }
    before = text;
  }
  // A heading close above the line would leave nothing to see above it.
  const far = (i: number): boolean => i >= 0 && (i === lo || ix.starts[line]! - ix.starts[i]! >= PIECE_BEFORE / 4);
  const start = (from: number): { from: number; head: number[]; indent: number } => ({ from, head: [], indent: 0 });
  if (far(heading)) return start(heading);
  if (far(block)) return start(block);
  // One block most of the way up.
  const inside = insideAt(ix, lo);
  if (inside) return { ...inside, indent: 0 };
  if (far(item)) return start(item);
  for (const i of [heading, block, item]) if (i >= 0) return start(i);
  // Text deep inside a list item: moved to the left, or it reads as code.
  const from = inner >= 0 ? inner : lo;
  return { from, head: [], indent: indentOf(lineText(ix, from)) };
}

/** Where a piece that starts at `from` ends: after a whole block when one
 *  ends in its last half, else after a line. */
function endOf(ix: LineIndex, line: number, from: number): number {
  const count = ix.starts.length;
  const limit = Math.min(ix.starts[line]! + PIECE_AFTER, ix.starts[from]! + PIECE_MAX);
  if (limit >= ix.text.length) return count;
  const hi = Math.max(line + 1, lineAtChar(ix, limit));
  const half = lineAtChar(ix, (ix.starts[line]! + limit) / 2);
  for (let i = hi; i > Math.max(half, line); i--) {
    if (fenceAround(ix, i)) continue;
    const text = lineText(ix, i);
    if (blank(text) || HEADING.test(text)) return i;
  }
  return hi;
}

/**
 * The piece around `line`. `restFrom` is the character the piece must not
 * start before: what is above it is already on the page.
 */
export function pieceAt(ix: LineIndex, line: number, restFrom = 0): Piece {
  const first = lineAtChar(ix, restFrom);
  const at = Math.max(first, Math.min(line, ix.starts.length - 1));
  const lo = Math.max(first, lineAtChar(ix, Math.max(0, ix.starts[at]! - PIECE_BEFORE)));
  // The part on the page ends between two blocks (firstPart), so the rest
  // can start where it does.
  const { from, head, indent } = lo === first && !fenceAround(ix, first) ? { from: first, head: [], indent: 0 } : startOf(ix, at, lo);
  const to = endOf(ix, at, from);
  const start = Math.max(ix.starts[from]!, restFrom);
  let text = ix.text.slice(start, Math.min(to < ix.starts.length ? ix.starts[to]! : ix.text.length, start + PIECE_MAX));
  if (indent) text = text.replace(new RegExp(`^[ \\t]{1,${indent}}`, "gm"), "");
  if (head.length) text = head.map((i) => `${lineText(ix, i)}\n`).join("") + text;
  return { text, from, to, head };
}

/** The document's line (from 1, as the page's line marks) of a line of the
 *  piece's text (from 1). The opening line of a long code block counts as the
 *  line just before the code shown: a line of code is found by its distance
 *  from it (spot.ts). */
export function lineInDocument(piece: Pick<Piece, "from" | "head">, line: number): number {
  if (piece.head.length === 1 && line === 1) return piece.from;
  return line <= piece.head.length ? piece.head[line - 1]! + 1 : piece.from + line - piece.head.length;
}

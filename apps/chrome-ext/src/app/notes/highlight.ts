// AI REVIEW NOTES — range/highlight helpers (feature map: notes/NotesContext.tsx).
//
// Pure, framework-free DOM helpers (no React, no host store) so they're easy to
// test and reuse. Range resolution for note highlights: a live DOM `Range` is
// fragile — when
// shiki re-highlights a code block (or React re-renders), the text nodes the
// range points at get detached and the CSS highlight stops painting. Instead
// we store the quoted text + an anchor offset and RE-RESOLVE a fresh Range
// from the current DOM whenever we (re)build the highlights. That survives any
// re-render because the text is re-found each time.

import { PIECE_ATTR } from "@filemark/core";
import { BODY_SELECTOR, DATA_LINE_ATTR, DATA_LINE_END_ATTR, HEADING_SELECTOR } from "./constants";

interface FlatSeg {
  node: Text;
  start: number;
}
interface Flat {
  text: string;
  segs: FlatSeg[];
}

/** Concatenate all text nodes under `body` into one string, remembering where
 *  each text node starts in that flat string. */
function buildFlat(body: HTMLElement): Flat {
  const segs: FlatSeg[] = [];
  let text = "";
  // Not the piece shown while a long file is read: the same words come again
  // once it is.
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (node) =>
    node instanceof Text ? NodeFilter.FILTER_ACCEPT : (node as Element).hasAttribute(PIECE_ATTR) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  );
  let n: Node | null;
  while ((n = walker.nextNode())) {
    const t = n as Text;
    segs.push({ node: t, start: text.length });
    text += t.data;
  }
  return { text, segs };
}

/** Map a flat-string index back to a (text node, offset) point. */
function pointAt(
  segs: FlatSeg[],
  index: number,
): { node: Text; offset: number } | null {
  // Last segment whose start <= index.
  let lo = 0;
  let hi = segs.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid]!.start <= index) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (found < 0) return null;
  const seg = segs[found]!;
  const offset = Math.min(index - seg.start, seg.node.data.length);
  return { node: seg.node, offset };
}

/** Flat-string index of a range's start within `body` (the note's anchor). */
export function anchorIndexOf(body: HTMLElement, range: Range): number {
  const { segs } = buildFlat(body);
  const target = range.startContainer;
  for (const seg of segs) {
    if (seg.node === target) return seg.start + range.startOffset;
    // A range that starts on an element (a whole block) starts at its first text.
    if (target.nodeType !== Node.TEXT_NODE && range.comparePoint(seg.node, 0) >= 0) return seg.start;
  }
  return 0;
}

/**
 * How far a place in the page is from a line of the body: 0 inside the block
 * that has it, else the lines between. Null when the place has no line.
 */
function linesAway(node: Node, line: number): number | null {
  const block = (node instanceof Element ? node : node.parentElement)?.closest(`[${DATA_LINE_ATTR}]`);
  const start = Number(block?.getAttribute(DATA_LINE_ATTR) ?? NaN);
  if (Number.isNaN(start)) return null;
  const end = Math.max(start, Number(block!.getAttribute(DATA_LINE_END_ATTR) ?? start) || start);
  return line < start ? start - line : line > end ? line - end : 0;
}

/**
 * Re-resolve a fresh Range for `quote` in the current `body`. Of repeated
 * text, the occurrence in the block with `line` (numbered as `data-line`,
 * from the body after the front matter) wins, then the one nearest to it,
 * then the one whose start is closest to `anchorIndex`. The line is the
 * stronger hint: the flat index moves when a long document draws more of
 * itself. Returns null if the text can't be found (e.g. it spanned block
 * boundaries — selection.toString() inserts newlines the DOM text doesn't).
 */
export function resolveRange(
  body: HTMLElement,
  quote: string,
  anchorIndex: number,
  line?: number,
): Range | null {
  if (!quote) return null;
  const { text, segs } = buildFlat(body);
  const found: { start: number; length: number }[] = [];

  // 1) Exact match.
  for (let from = 0; ; ) {
    const i = text.indexOf(quote, from);
    if (i < 0) break;
    found.push({ start: i, length: quote.length });
    from = i + 1;
  }

  // 2) Whitespace-insensitive fallback. `selection.toString()` joins across
  //    block boundaries with newlines, but the flattened DOM text concatenates
  //    text nodes with NO separator (e.g. two paragraphs → "fooBar", selection
  //    → "foo\nBar"). It can also differ in whitespace amount. So the exact
  //    indexOf above fails for any multi-line / cross-block selection. We match
  //    on the whitespace-STRIPPED skeleton of both and map the hit back to real
  //    flat indices. (Stripping all whitespace — not collapsing to a space —
  //    is what makes the zero-separator block boundary match.)
  if (!found.length) {
    const proj = stripWhitespace(text);
    const needle = quote.replace(/\s+/g, "");
    if (needle) {
      for (let nFrom = 0; ; ) {
        const ni = proj.norm.indexOf(needle, nFrom);
        if (ni < 0) break;
        const origStart = proj.map[ni]!;
        // End maps from the last matched skeleton char back to the original.
        found.push({ start: origStart, length: proj.map[ni + needle.length - 1]! - origStart + 1 });
        nFrom = ni + 1;
      }
    }
  }

  let best: { start: number; length: number } | null = null;
  let bestScore: [number, number] = [Infinity, Infinity];
  for (const f of found) {
    const at = line === undefined || found.length === 1 ? null : pointAt(segs, f.start);
    const away = at ? linesAway(at.node, line!) : null;
    const score: [number, number] = [away ?? Infinity, Math.abs(f.start - anchorIndex)];
    if (score[0] < bestScore[0] || (score[0] === bestScore[0] && score[1] < bestScore[1])) {
      best = f;
      bestScore = score;
    }
  }

  if (!best) return null;
  const a = pointAt(segs, best.start);
  const b = pointAt(segs, best.start + best.length);
  if (!a || !b) return null;
  try {
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    return range;
  } catch {
    return null;
  }
}

/** Strip ALL whitespace from `text`, returning the skeleton string plus a map
 *  from each skeleton index → original index (so a match in the skeleton maps
 *  back to real positions). Used to anchor a selection whose toString() carries
 *  newlines/whitespace the flattened DOM text doesn't. */
function stripWhitespace(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (!/\s/.test(ch)) {
      norm += ch;
      map.push(i);
    }
  }
  return { norm, map };
}

/** The active rendered-markdown body element, or null. */
export function getBody(): HTMLElement | null {
  return document.querySelector<HTMLElement>(BODY_SELECTOR);
}

/** Walk up from a DOM node to the nearest element with the given attribute
 *  (stamped by remarkSourceLine in @filemark/mdx). */
function attrLine(node: Node | null, attr: typeof DATA_LINE_ATTR | typeof DATA_LINE_END_ATTR): number | null {
  let el = node instanceof Element ? node : node?.parentElement ?? null;
  while (el) {
    const v = el.getAttribute?.(attr);
    if (v != null) {
      const n = parseInt(v, 10);
      if (!Number.isNaN(n)) return n;
    }
    el = el.parentElement;
  }
  return null;
}

/**
 * Precise source-line reference from the stamped DOM: "42", "42–45", or "".
 * `data-line` is numbered from the POST-frontmatter body (MDXViewer strips the
 * `---…---` block before parsing), so `offset` (frontmatter line count) is added
 * to report whole-file lines — matching the raw-text `findLine` fallback, which
 * searches the original source. Without this, notes on any doc with frontmatter
 * report a line number short by the frontmatter's length.
 */
export function domLineRange(range: Range, offset: number): string {
  const start = attrLine(range.startContainer, DATA_LINE_ATTR);
  if (start == null) return "";
  const end =
    attrLine(range.endContainer, DATA_LINE_ATTR) ??
    attrLine(range.startContainer, DATA_LINE_END_ATTR) ??
    start;
  const s = start + offset;
  const e = end + offset;
  if (e === s) return String(s);
  return s < e ? `${s}–${e}` : `${e}–${s}`;
}

/** Walk the rendered body's headings and return the text of the last one that
 *  starts at or before the selection — i.e. the section the selection is in. */
export function nearestHeading(body: HTMLElement, range: Range): string {
  const headings = Array.from(
    body.querySelectorAll<HTMLElement>(HEADING_SELECTOR),
  );
  let found = "";
  for (const h of headings) {
    // DOCUMENT_POSITION_FOLLOWING (4) = h comes after the range start → stop.
    const pos = range.startContainer.compareDocumentPosition(h);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) break;
    found = h.textContent?.trim() ?? "";
  }
  return found;
}

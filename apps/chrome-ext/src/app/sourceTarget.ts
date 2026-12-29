import { drawTo, SCROLL_CLAIM_EVENT } from "@filemark/core";
import { frontmatterLineOffset } from "@filemark/mdx";
import { RAW_PART_ATTR, rawLineRange, rawPartOf, rawPartsIn } from "./rawParts";

/** A heading's slug, the way rehype-slug builds ids closely enough to match. */
function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^#+\s*/, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/**
 * The rendered element for a source line or heading, or null when it is not
 * in the DOM (yet). A line wins: two headings can have the same text. `line` counts from 1 in the file as it is on disk; the
 * rendered `data-line` marks count from the end of the frontmatter.
 */
/** The line (from 1) of the `#` heading whose slug is `want`, outside the frontmatter and code fences. */
export function headingLine(content: string, want: string): number | null {
  let fence: string | null = null;
  const lines = content.split("\n");
  for (let i = frontmatterLineOffset(content); i < lines.length; i++) {
    const text = lines[i]!;
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (mark && (!fence || mark.startsWith(fence))) {
      fence = fence ? null : mark;
      continue;
    }
    if (fence) continue;
    const heading = /^ {0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/.exec(text);
    if (heading && slug(heading[1]!) === want) return i + 1;
  }
  return null;
}

export function findSourceElement(
  root: ParentNode,
  at: { line?: number; heading?: string },
  content: string,
): HTMLElement | null {
  if (at.heading && at.line === undefined) {
    const want = slug(at.heading);
    // A long document drawn by section draws the heading's part first. Not
    // there before the read is done: nothing yet; the caller waits (whenRead).
    const headingAt = headingLine(content, want);
    if (!drawTo(root, headingAt === null ? { id: want } : { line: headingAt - frontmatterLineOffset(content) })) return null;
    // Raw view: the heading's line in the source, or the part it is in.
    const parts = rawPartsIn(root);
    if (parts.length > 0) return headingAt === null ? null : rawPartOf(parts, headingAt);
    const raw = root.querySelectorAll<HTMLElement>("[data-fv-raw] .line");
    if (raw.length > 0) {
      const line = headingLine(content, want);
      return line === null ? null : (raw[line - 1] ?? null);
    }
    for (const h of root.querySelectorAll<HTMLElement>(
      "h1,h2,h3,h4,h5,h6",
    )) {
      if (h.id === want || slug(h.textContent ?? "") === want) return h;
    }
    return null;
  }
  if (at.line === undefined) return null;

  // Raw view of a big file: the part with the line (sourceLineRange finds the line in it).
  const parts = rawPartsIn(root);
  if (parts.length > 0) return rawPartOf(parts, at.line);
  // Raw view: one span per source line.
  const rawLines = root.querySelectorAll<HTMLElement>("[data-fv-raw] .line");
  if (rawLines.length > 0) {
    return rawLines[Math.min(at.line, rawLines.length) - 1] ?? null;
  }

  // Rendered view: the smallest block that holds the line, else the last block
  // that starts before it (blank lines, or blocks that carry no mark).
  const line = Math.max(1, at.line - frontmatterLineOffset(content));
  // A long document drawn by section draws the part with the line first.
  // Before the read is done a line past its first part is not in the page:
  // the last block there is not the line, and a jump to it would cancel the
  // body's own jump to the line once it is read (BIG_FILES.md, "Keeping the
  // place"). The caller waits with whenRead and looks again.
  if (!drawTo(root, { line })) return null;
  let holds: { el: HTMLElement; span: number } | null = null;
  let before: { el: HTMLElement; start: number } | null = null;
  let first: HTMLElement | null = null;
  for (const el of root.querySelectorAll<HTMLElement>("[data-line]")) {
    first ??= el;
    const start = Number(el.dataset.line);
    const end = Number(el.dataset.lineEnd ?? start);
    if (start <= line && line <= end && (!holds || end - start <= holds.span)) {
      holds = { el, span: end - start };
    }
    if (start <= line && (!before || start >= before.start)) {
      before = { el, start };
    }
  }
  return holds?.el ?? before?.el ?? first;
}

/**
 * The part of `el` drawn for source line `at.line`, when `el` holds more than
 * one: a line of a paragraph (with line breaks on, each source line ends in a
 * <br>) or of a code block. Null when the line is the block's first one, or
 * the block has no separate lines (then the whole block is the target). In a
 * part of a big file's raw view: the line, also of a heading.
 */
export function sourceLineRange(el: HTMLElement, at: { line?: number; heading?: string }, content: string): Range | null {
  if (el.hasAttribute(RAW_PART_ATTR)) {
    const line = at.line ?? (at.heading ? headingLine(content, slug(at.heading)) : null);
    return line === null ? null : rawLineRange(el, line);
  }
  if (at.line === undefined || el.dataset.line === undefined) return null;
  const offset = Math.max(1, at.line - frontmatterLineOffset(content)) - Number(el.dataset.line);
  if (offset <= 0) return null;
  const range = document.createRange();
  // A code block: its first source line is the fence, then one .line per line.
  const codeLines = el.querySelectorAll<HTMLElement>(".line");
  if (codeLines.length > 0) {
    const line = codeLines[offset - 1];
    if (!line) return null;
    range.selectNodeContents(line);
  } else {
    const breaks = [...el.querySelectorAll("br")].filter((br) => br.closest("[data-line]") === el);
    if (offset > breaks.length) return null;
    range.setStartAfter(breaks[offset - 1]!);
    const next = breaks[offset];
    if (next) range.setEndBefore(next);
    else range.setEnd(el, el.childNodes.length);
  }
  return range.getClientRects().length > 0 ? range : null;
}

const LINE_MARK = "fv-line-flash";
/** How long a jump keeps its line in place while the page above it is still being drawn. */
const FOLLOW_MS = 3000;
/** What the reader does to scroll by themselves. */
const INPUTS = ["wheel", "touchstart", "keydown", "mousedown"] as const;
/** Ends the last jump's following. A jump that has ended puts back this
 *  module-level no-op, not a new `() => {}` made inside `follow`: that one
 *  would keep `follow`'s scope, and with it the jump's target and, on a big
 *  document, the whole document after its tab was left or closed
 *  (packages/mdx-viewer/BIG_FILES.md, "Memory with many tabs"). */
const NOT_FOLLOWING = (): void => {};
let stopFollowing = NOT_FOLLOWING;

/**
 * Keeps aiming at a jump's line while the page grows: a diagram, chart or
 * image drawn late moves the line, and a smooth scroll already on its way
 * would still end where the line was. Stops when the reader scrolls, another
 * jump claims the box, or after a while.
 */
function follow(box: HTMLElement, aim: () => void): void {
  let height = box.scrollHeight;
  let frame = 0;
  const started = performance.now();
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of INPUTS) box.removeEventListener(type, stop);
    box.removeEventListener(SCROLL_CLAIM_EVENT, stop);
    if (stopFollowing === stop) stopFollowing = NOT_FOLLOWING;
  };
  const tick = () => {
    if (performance.now() - started > FOLLOW_MS) return stop();
    if (box.scrollHeight !== height) {
      height = box.scrollHeight;
      aim();
    }
    frame = requestAnimationFrame(tick);
  };
  for (const type of INPUTS) box.addEventListener(type, stop, { passive: true });
  box.addEventListener(SCROLL_CLAIM_EVENT, stop);
  stopFollowing = stop;
  frame = requestAnimationFrame(tick);
}

/**
 * Brings a jump's target into the middle of what the box shows, below what
 * sticks to its top (the raw view's label), and marks it: the line itself when
 * it is part of a block, else the block. Returns what takes the mark away.
 */
export function revealSourceTarget(box: HTMLElement | null, el: HTMLElement, part: Range | null): () => void {
  const highlights = typeof CSS !== "undefined" && "highlights" in CSS ? CSS.highlights : null;
  // The last jump's line mark goes, also when its timer was cancelled.
  highlights?.delete(LINE_MARK);
  stopFollowing();
  if (!box) el.scrollIntoView({ block: "center", behavior: "smooth" });
  else {
    const aim = () => {
      const rect = (part ?? el).getBoundingClientRect();
      const view = box.getBoundingClientRect();
      let stuck = 0;
      for (const s of box.querySelectorAll<HTMLElement>(".sticky")) {
        if (!s.closest("table") && getComputedStyle(s).position === "sticky") stuck = Math.max(stuck, s.offsetHeight);
      }
      const room = box.clientHeight - stuck;
      const gap = 8;
      // Taller than the room: its start goes to the top, below what sticks there.
      const above = rect.height > room - 2 * gap ? gap : (room - rect.height) / 2;
      box.scrollTo({ top: box.scrollTop + rect.top - view.top - stuck - above, behavior: "smooth" });
    };
    aim();
    follow(box, aim);
  }
  if (part && highlights) {
    const mark = new Highlight(part);
    highlights.set(LINE_MARK, mark);
    return () => {
      if (highlights.get(LINE_MARK) === mark) highlights.delete(LINE_MARK);
    };
  }
  el.classList.add("fv-task-flash");
  return () => el.classList.remove("fv-task-flash");
}

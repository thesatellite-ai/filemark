import { READ_ATTR, SCROLL_CLAIM_EVENT, SECTIONS_ATTR, whenRead } from "@filemark/core";
import { frontmatterLineOffset } from "@filemark/mdx";
import { findSourceElement } from "@/app/sourceTarget";

/**
 * The same place in the page and in the text: the file's line at the top of
 * a page box, and scrolling a page box so a line is at its top. Lines are the
 * file's, from 1; a fraction is a share of the way through a block's lines.
 */

const LINE = "[data-line]";

/** The block of the page that crosses height y, or the first one below it. */
function blockAt(box: HTMLElement, y: number): HTMLElement | null {
  let below: HTMLElement | null = null;
  let crossing: HTMLElement | null = null;
  for (const el of box.querySelectorAll<HTMLElement>(LINE)) {
    const r = el.getBoundingClientRect();
    if (r.height === 0) continue;
    // The deepest block wins: a list item over its list.
    if (r.top <= y && r.bottom > y) crossing = el;
    else if (r.top > y && !below) below = el;
    if (below && !crossing) break;
  }
  return crossing ?? below;
}

const linesOf = (el: HTMLElement): { start: number; end: number } => {
  const start = Number(el.dataset.line);
  return { start, end: Math.max(start, Number(el.dataset.lineEnd ?? start)) };
};

/** The file's line at the top of the page box, with a fraction; null when the page has no lines. */
export function pageTopLine(box: HTMLElement, text: string): number | null {
  const top = box.getBoundingClientRect().top + 1;
  const el = blockAt(box, top);
  if (!el) return null;
  const { start, end } = linesOf(el);
  const r = el.getBoundingClientRect();
  const share = r.top >= top ? 0 : Math.min(1, (top - r.top) / r.height);
  return start + share * (end - start + 1) + frontmatterLineOffset(text);
}

/** Scrolls the page box so the file's line (with a fraction) is at its top. False when the page does not have it yet. */
export function scrollPageTo(box: HTMLElement, line: number, text: string): boolean {
  const whole = Math.max(1, Math.floor(line));
  const el = findSourceElement(box, { line: whole }, text);
  if (!el || !el.matches(LINE)) return false;
  const { start, end } = linesOf(el);
  const inner = Math.max(0, line - frontmatterLineOffset(text) - start) / (end - start + 1);
  const r = el.getBoundingClientRect();
  const target = box.scrollTop + r.top - box.getBoundingClientRect().top + Math.min(1, inner) * r.height;
  // Moved by the editor: the page's own restore of its place must not pull it back.
  box.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
  box.scrollTo({ top: Math.max(0, target), behavior: "instant" });
  return true;
}

/** Waits for the page of this file in the box, then puts the line at its top. Gives up after a while. */
export function showLineWhenDrawn(findBox: () => HTMLElement | null, fileId: string, line: number, text: () => string): void {
  const until = performance.now() + 3000;
  const tick = () => {
    const box = findBox();
    const page = box?.querySelector(`[data-fv-file="${CSS.escape(fileId)}"]`);
    if (box && page && page.querySelector(LINE) && scrollPageTo(box, line, text())) return;
    // A long file still being read has only its first part in the page:
    // look again once it is read, however long that takes.
    if (box && page?.querySelector(`[${SECTIONS_ATTR}]:not([${READ_ATTR}])`)) return void whenRead(box).then(() => requestAnimationFrame(tick));
    if (performance.now() < until) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

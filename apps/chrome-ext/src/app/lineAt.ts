import { frontmatterLineOffset } from "@filemark/mdx";
import { rawLineRange, rawPartOf, rawPartsIn, rawPartsLineAt } from "./rawParts";
import { findSourceElement } from "./sourceTarget";

/*
 * Which line of the file is drawn at a height, in the rendered and the raw
 * view, and the way back: the height of a line. Lines count from 1 in the file
 * as it is on disk.
 */

/** Height of what sticks to the top of a scroll box (the raw view's label). */
export function stuckHeight(box: HTMLElement): number {
  let stuck = 0;
  for (const s of box.querySelectorAll<HTMLElement>(".sticky")) {
    if (!s.closest("table") && getComputedStyle(s).position === "sticky") stuck = Math.max(stuck, s.offsetHeight);
  }
  return stuck;
}

/** Raw view: one element per line of the file. */
export function rawLineAt(lines: NodeListOf<HTMLElement>, y: number): number | null {
  for (let i = 0; i < lines.length; i++) if (lines[i]!.getBoundingClientRect().bottom > y) return i + 1;
  return lines.length || null;
}

/** The raw view before its colours are ready: one plain block of text, one line per line height. */
function plainRaw(box: HTMLElement): { pre: HTMLElement; top: number; height: number } | null {
  const pre = box.querySelector<HTMLElement>("[data-fv-raw] pre");
  if (!pre || pre.querySelector(".line")) return null;
  const css = getComputedStyle(pre);
  const height = parseFloat(css.lineHeight);
  if (!(height > 0)) return null;
  return { pre, top: pre.getBoundingClientRect().top + (parseFloat(css.paddingTop) || 0), height };
}

/** Raw view: the line at height y; undefined when the box shows no raw view. */
export function rawViewLineAt(box: HTMLElement, y: number): number | null | undefined {
  const parts = rawPartsIn(box);
  if (parts.length) return rawPartsLineAt(parts, y);
  const raw = box.querySelectorAll<HTMLElement>("[data-fv-raw] .line");
  if (raw.length) return rawLineAt(raw, y);
  const plain = plainRaw(box);
  if (!plain) return undefined;
  const lines = plain.pre.textContent?.split("\n").length ?? 1;
  return Math.min(lines, Math.max(1, Math.floor((y - plain.top) / plain.height) + 1));
}

/**
 * Rendered view: the line drawn at height y. The deepest block marked with
 * its lines that crosses y, then the line inside it (a paragraph's lines end
 * in <br>, a code block has one element per line). Between blocks: the next
 * block below ("down") or the last one above ("up"). Lines count from the end
 * of the frontmatter.
 */
export function renderedLineAt(box: HTMLElement, y: number, between: "down" | "up"): number | null {
  let crossing: HTMLElement | null = null;
  let below: HTMLElement | null = null;
  let above: HTMLElement | null = null;
  // From the top down, only into what is at y. Off screen a block's inside has
  // no layout yet, and asking where each part of it is makes the browser do
  // them all (5 s for 500 KB, packages/mdx-viewer/BIG_FILES.md).
  const look = (parent: Element): void => {
    for (const el of parent.children) {
      if (!(el instanceof HTMLElement)) continue;
      const marked = el.dataset.line !== undefined ? el : el.querySelector<HTMLElement>("[data-line]");
      if (!marked) continue;
      const r = el.getBoundingClientRect();
      // No height of its own (its parts may have one), or at y: look inside.
      if (r.height === 0) look(el);
      else if (r.top > y) below ??= marked;
      else if (r.bottom <= y) above = el;
      else {
        if (marked === el) crossing = el;
        look(el);
      }
    }
  };
  look(box);
  if (above) above = lastMarked(above);
  const el = crossing ?? (between === "down" ? below : above) ?? below ?? above;
  if (!el) return null;
  const start = Number(el.dataset.line);
  const end = Number(el.dataset.lineEnd ?? start);
  // Nothing at y: the block below starts in sight, the one above ends in sight.
  if (!crossing) return el === above && between === "up" ? end : start;
  return lineInside(el, y);
}

/** The last block marked with its lines in an element that has one, or is one. */
function lastMarked(el: HTMLElement): HTMLElement {
  return [...el.querySelectorAll<HTMLElement>("[data-line]")].at(-1) ?? el;
}

/** The line of a block that crosses y. */
function lineInside(el: HTMLElement, y: number): number {
  const start = Number(el.dataset.line);
  const end = Number(el.dataset.lineEnd ?? start);
  if (end <= start) return start;
  return Math.min(end, start + linesAbove(el, y));
}

/** How many of a block's source lines end above y. */
function linesAbove(el: HTMLElement, y: number): number {
  // A code block: its first source line is the fence, then one .line per line.
  const code = el.querySelectorAll<HTMLElement>(".line");
  if (code.length) {
    const at = [...code].findIndex((l) => l.getBoundingClientRect().bottom > y);
    return at < 0 ? code.length : at + 1;
  }
  const breaks = [...el.querySelectorAll("br")].filter((br) => br.closest("[data-line]") === el);
  return breaks.filter((br) => br.getBoundingClientRect().bottom <= y).length;
}

/** The line of the file at the top of the box, below what sticks there; null where the view can't tell. */
export function lineAtTop(box: HTMLElement, text: string): number | null {
  const y = box.getBoundingClientRect().top + stuckHeight(box) + 1;
  const raw = rawViewLineAt(box, y);
  if (raw !== undefined) return raw;
  if (!box.querySelector("[data-line]")) return null;
  // Only looks: it runs while a view is being made (no drawing from here).
  // The block at that height, found at once; else every block is looked at.
  const view = box.getBoundingClientRect();
  const hit = typeof document.elementFromPoint === "function" ? document.elementFromPoint(view.left + view.width / 2, y) : null;
  const block = hit && box.contains(hit) ? hit.closest<HTMLElement>("[data-line]") : null;
  const line = block && box.contains(block) ? lineInside(block, y) : renderedLineAt(box, y, "down");
  return line === null ? null : line + frontmatterLineOffset(text);
}

/**
 * Where a line of the file is on screen (its top), or null when it is not in
 * the page yet (a long document still being read, the raw view not drawn).
 */
export function lineTop(box: HTMLElement, line: number, text: string): number | null {
  const part = rawPartOf(rawPartsIn(box), line);
  if (part) return rawLineRange(part, line).getBoundingClientRect().top;
  const plain = plainRaw(box);
  if (plain) return plain.top + (line - 1) * plain.height;
  const el = findSourceElement(box, { line }, text);
  if (!el) return null;
  if (el.closest("[data-fv-raw]")) return el.getBoundingClientRect().top;
  // A line inside a block: the block's top, plus the lines of it above.
  const start = Number(el.dataset.line) + frontmatterLineOffset(text);
  const rect = el.getBoundingClientRect();
  const lines = line - start;
  if (lines <= 0) return rect.top;
  const code = el.querySelectorAll<HTMLElement>(".line");
  if (code.length) return code[lines - 1]?.getBoundingClientRect().top ?? rect.top;
  const breaks = [...el.querySelectorAll("br")].filter((br) => br.closest("[data-line]") === el);
  return breaks[lines - 1]?.getBoundingClientRect().bottom ?? rect.top;
}

import { type RefObject, useEffect, useRef } from "react";
import { SCROLL_CLAIM_EVENT, whenRead } from "@filemark/core";
import { lineAtTop, lineTop, stuckHeight } from "../lineAt";

/*
 * A switch between the rendered and the raw view keeps the line the reader
 * was at: the new view opens with that line at its top.
 */

interface Switch {
  fileId: string;
  /** The view switched to. */
  mode: string;
  /** The line of the file (from 1, as on disk) to put at the top. */
  line: number;
}

/** How long a switch waits for its line to be in the page (a long file still being read). */
const SWITCH_WAIT_MS = 30_000;
/** Keeps the line in place for this long while the page around it is still drawn. */
const SWITCH_HOLD_MS = 1500;
/** What the reader does to scroll by themselves, and another jump. */
const BOX_INPUTS = ["wheel", "touchstart", "mousedown", SCROLL_CLAIM_EVENT] as const;

/** Views that show the file's lines. */
const hasLines = (mode: string): boolean => mode === "raw" || mode === "rendered";

/** The scroll box a view is drawn in (the active pane's, or the other side's). */
export const boxOf = (el: HTMLElement | null): HTMLElement | null => el?.closest<HTMLElement>("[data-fv-viewer-scroll],[data-fv-pane-scroll]") ?? null;

/**
 * Notes the line at the top when `mode` changes (while rendering, when the
 * view on screen is still the one being left), then puts it at the top of
 * the new view once that is drawn. `view` is the drawn view's element,
 * `text` the drawn text, `ready` true when the view drawn is `fileId`'s.
 */
export function useLineAcrossViews(
  fileId: string | null,
  mode: string,
  ready: boolean,
  view: RefObject<HTMLElement | null>,
  text: RefObject<string | null>,
): void {
  const shown = useRef(mode);
  const pending = useRef<Switch | null>(null);
  if (shown.current !== mode) {
    const from = shown.current;
    shown.current = mode;
    pending.current = null;
    const el = view.current;
    const box = boxOf(el);
    if (hasLines(from) && hasLines(mode) && fileId && box && el?.dataset.fvFile === fileId && text.current != null) {
      const line = lineAtTop(box, text.current);
      if (line !== null) pending.current = { fileId, mode, line };
    }
  }

  useEffect(() => {
    const want = pending.current;
    if (!want || !ready || want.fileId !== fileId || want.mode !== mode) return;
    const box = boxOf(view.current);
    if (!box) return;
    pending.current = null;
    return holdLine(box, want.line, () => text.current ?? "");
  }, [fileId, mode, ready, view, text]);
}

/**
 * Puts a line of the file at the top of the box and holds it there while the
 * page around it is still drawn, until the reader scrolls. Returns what ends it.
 */
export function holdLine(box: HTMLElement, line: number, text: () => string): () => void {
  let done = false;
  let frame = 0;
  let holdUntil = 0;
  const until = performance.now() + SWITCH_WAIT_MS;
  const stop = (): void => {
    done = true;
    cancelAnimationFrame(frame);
  };
  const put = (): void => {
    if (done || !box.isConnected) return stop();
    const y = lineTop(box, line, text());
    if (y === null) {
      // A view without source lines (JSON, a table file) has no such place.
      if (!box.querySelector("[data-line],[data-fv-raw]")) return stop();
      // Not in the page yet: once the file is read, or a little later.
      if (performance.now() > until) return stop();
      void whenRead(box).then((waited) => {
        if (done) return;
        if (waited) put();
        else window.setTimeout(put, 100);
      });
      return;
    }
    const off = y - box.getBoundingClientRect().top - stuckHeight(box);
    if (Math.abs(off) >= 1) box.scrollTop += off;
    // Held there a moment: parts drawn next to it get their real heights.
    holdUntil ||= performance.now() + SWITCH_HOLD_MS;
    if (performance.now() < holdUntil) frame = requestAnimationFrame(put);
    else stop();
  };
  // A long document's body puts back its own remembered place: this goes
  // first, as a jump the reader asked for.
  box.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
  for (const type of BOX_INPUTS) box.addEventListener(type, stop, { passive: true });
  document.addEventListener("keydown", stop, { passive: true, capture: true });
  frame = requestAnimationFrame(put);
  return () => {
    stop();
    for (const type of BOX_INPUTS) box.removeEventListener(type, stop);
    document.removeEventListener("keydown", stop, { capture: true });
  };
}

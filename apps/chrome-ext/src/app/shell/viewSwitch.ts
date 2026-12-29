import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";
import { SCROLL_CLAIM_EVENT, type ScrollClaim, whenRead } from "@filemark/core";
import { lineAtTop, lineTop, stuckHeight } from "../lineAt";

/*
 * A switch between the rendered and the raw view keeps the line the reader
 * was at: the new view opens with that line at its top. So does a file that
 * was left in one view and comes back in the other, its view having been
 * switched meanwhile (by the other side, which can have the same file in
 * another view): its scroll position fits only the view it was left in.
 */

interface Switch {
  fileId: string;
  /** The view switched to. */
  mode: string;
  /** The line of the file (from 1, as on disk) to put at the top. */
  line: number;
}

/** Where a file was left: its view, the line at the top, and the scroll position the host has saved. */
interface Left {
  mode: string;
  line: number;
  top: number;
}

/** The files left in this window, the last one newest. */
const left = new Map<string, Left>();
const LEFT_KEPT = 200;

/** Notes where a file is left, while its view is still in the page. */
function noteLeft(fileId: string, mode: string, el: HTMLElement | null, text: string | null): void {
  // Whatever was noted before is not its place any more.
  left.delete(fileId);
  const box = boxOf(el);
  if (!hasLines(mode) || !box || el?.dataset.fvFile !== fileId || text === null) return;
  // At the very top there is no line to keep; hidden, there is nothing to look at.
  if (box.scrollTop <= 0 || box.clientHeight === 0) return;
  const line = lineAtTop(box, text);
  if (line === null) return;
  left.set(fileId, { mode, line, top: box.scrollTop });
  if (left.size > LEFT_KEPT) left.delete(left.keys().next().value!);
}

/** Whether the host has put the box back to `top`; a shorter page stops at its end. */
function isPutBack(box: HTMLElement, top: number): boolean {
  const cut = box.scrollTop > 0 && box.scrollTop < top && box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
  return cut || Math.abs(box.scrollTop - top) < 2;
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
 * the new view once that is drawn. The same for a file that comes back in
 * another view than it was left in. `view` is the drawn view's element,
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
  const shownFile = useRef(fileId);
  /** The text on screen; `text` is the next file's already when one is left. */
  const drawn = useRef<string | null>(null);
  if (shownFile.current !== fileId) {
    if (shownFile.current) noteLeft(shownFile.current, shown.current, view.current, drawn.current);
    shownFile.current = fileId;
  }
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

  useLayoutEffect(() => {
    drawn.current = text.current;
  });
  // The viewer goes with its file (the editor or a page of the host in its place).
  useLayoutEffect(
    () => () => {
      if (shownFile.current) noteLeft(shownFile.current, shown.current, view.current, drawn.current);
    },
    [view],
  );

  // Back in another view: the line it was left at.
  useEffect(() => {
    const was = fileId && ready ? left.get(fileId) : undefined;
    if (!fileId || !was) return;
    left.delete(fileId);
    if (was.mode === mode || !hasLines(mode)) return;
    let release: (() => void) | undefined;
    // A frame later: the host puts back the scroll position after this. Not
    // that position: it wants another place (a link to the file's top, another
    // tab group).
    const frame = requestAnimationFrame(() => {
      const box = boxOf(view.current);
      if (box && isPutBack(box, was.top)) release = holdLine(box, was.line, () => text.current ?? "");
    });
    return () => {
      cancelAnimationFrame(frame);
      release?.();
    };
  }, [fileId, mode, ready, view, text]);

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
  let claiming = false;
  const claim = (): void => {
    claiming = true;
    box.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
    claiming = false;
  };
  /** A long document's body, once read, holds the place it showed before: not this line. */
  let taken = false;
  const onInput = (e: Event): void => {
    if (claiming) return;
    if (e.type === SCROLL_CLAIM_EVENT && (e as CustomEvent<ScrollClaim | null>).detail?.keepsPlace) taken = true;
    else stop();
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
    if (taken) {
      taken = false;
      claim();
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
  claim();
  for (const type of BOX_INPUTS) box.addEventListener(type, onInput, { passive: true });
  document.addEventListener("keydown", stop, { passive: true, capture: true });
  frame = requestAnimationFrame(put);
  return () => {
    stop();
    for (const type of BOX_INPUTS) box.removeEventListener(type, onInput);
    document.removeEventListener("keydown", stop, { capture: true });
  };
}

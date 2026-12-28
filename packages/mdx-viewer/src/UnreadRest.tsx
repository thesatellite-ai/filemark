/**
 * The part of a long document that is not read yet (SectionedBody): a box of
 * about its height, and in it, where the reader is, a small piece of the text.
 *
 * Reading a file of several megabytes takes many seconds. A reader who was
 * far down it when the window was loaded again, or who scrolls down before
 * the read is done, would look at an empty box all that time. So a few
 * screens of text around their place (pieceAt) are read here on the page at
 * once, with the viewer's own plugins and components.
 *
 * The piece is a picture of the text for those seconds, not a part of the
 * document (pieceMarks.ts): it is `inert`, find in page skips it, and nothing
 * that looks for a line or a heading can take it for the real one. When the
 * read is done SectionedBody asks what is at the top of the screen (`seen`)
 * and puts the same line of the real text there.
 * See BIG_FILES.md, "A place not read yet".
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { PIECE_ATTR, type FileLinks } from "@filemark/core";
import { indexLines, lineAtChar, pieceAt, type LineIndex, type Piece } from "./pieceAt";
import { InPiece, PIECE_LINE_ATTR, piecePlugins } from "./pieceMarks";
import { markdownPlugins } from "./pipeline";
import { frameOf, scrollerOf } from "./scroller";
import { findLine, spotAt, type Spot } from "./spot";
import { urlTransformFor } from "./urlTransform";

/** A new piece is made once the page has been still this long, or after
 *  PIECE_LATEST_MS of scrolling without a stop. */
const PIECE_SETTLE_MS = 80;
const PIECE_LATEST_MS = 250;
/** A new piece is made when this little of the present one is left above or
 *  below the screen. */
const PIECE_SPARE_PX = 200;
/** How often a place still being fetched is asked for again. */
const START_RETRY_MS = 15;

/** What the reader sees of the piece. */
export interface Seen {
  /** What is at the top of the screen; null when that is above the box. */
  top: Spot | null;
  /** The lines on the screen. */
  from: number;
  to: number;
}

export interface UnreadRestHandle {
  /** Null when no piece is on the screen. */
  seen(): Seen | null;
}

/** How the piece is held: at the top of the box (the text goes on from the
 *  part above), at its end, or with one line on the screen where it was when
 *  the page was scrolled to `scrollTop`. Not by its place in the box: the part
 *  above grows while its code is coloured, and moves the box. */
type Anchor = "top" | "end" | (Spot & { scrollTop: number });

export interface UnreadRestProps {
  /** The marks of the box as a section not drawn yet. */
  attrs: Record<string, string | number>;
  height: number;
  text: string;
  /** The character the rest starts at. */
  from: number;
  lineOffset: number;
  ownTags: ReadonlySet<string>;
  glossaryTerms: Map<string, string>;
  fileLinks?: FileLinks;
  components: Components;
  /** The read failed: the rest never comes. */
  failed: boolean;
  /** Where the reader was in this document, when the page is still there. */
  startSpot(): Spot | "wait" | null;
  /** Whether the reader has moved the page themselves. */
  readerMoved(): boolean;
  handle: MutableRefObject<UnreadRestHandle | null>;
}

export function UnreadRest(p: UnreadRestProps) {
  const { attrs, height, text, from, lineOffset, ownTags, glossaryTerms, fileLinks, components, failed, startSpot, readerMoved, handle } = p;
  const boxRef = useRef<HTMLDivElement>(null);
  const pieceRef = useRef<HTMLDivElement>(null);
  const [piece, setPiece] = useState<Piece | null>(null);
  const pieceNow = useRef(piece);
  pieceNow.current = piece;
  const anchor = useRef<Anchor>("top");
  /** Made on the first need: a reader at the top never needs it. */
  const index = useRef<LineIndex | null>(null);

  const node = useMemo<ReactNode>(() => {
    if (!piece) return null;
    const plugins = piecePlugins(markdownPlugins({ fileLinks, ownTags, lineOffset, glossaryTerms }), piece, ownTags);
    return ReactMarkdown({ ...plugins, urlTransform: urlTransformFor(fileLinks), components, children: piece.text });
  }, [piece, fileLinks, ownTags, lineOffset, glossaryTerms, components]);

  /** The screen, the box and the piece on it, as heights of the window. */
  const measure = useRef(() => {
    const box = boxRef.current;
    const scroller = box && scrollerOf(box);
    if (!box || !scroller || scroller.clientHeight === 0) return null;
    const view = frameOf(scroller);
    const b = box.getBoundingClientRect();
    const at = pieceNow.current && pieceRef.current?.getBoundingClientRect();
    return { scroller, view, top: b.top, bottom: b.bottom, height: b.height, piece: at ? { top: Math.max(b.top, at.top), bottom: Math.min(b.bottom, at.bottom) } : null };
  }).current;

  /** Says in the empty part of the box that it is loading, unless text is there. */
  const markCovered = useRef(() => {
    const m = measure();
    if (!m) return;
    const middle = m.view.top + (m.view.bottom - m.view.top) * 0.45;
    const bare = middle >= m.top && middle < m.bottom && !(m.piece && m.piece.top <= middle && middle < m.piece.bottom);
    boxRef.current!.toggleAttribute("data-fv-covered", !bare);
  }).current;

  /** Puts the piece where its anchor says. */
  const align = useRef(() => {
    const el = pieceRef.current;
    const m = measure();
    if (!m || !el) return;
    const a = anchor.current;
    el.style.bottom = a === "end" ? "0" : "";
    el.style.top = a === "end" ? "auto" : a === "top" ? "0" : el.style.top || "0";
    if (typeof a === "object") {
      const line = findLine([el], a.line, PIECE_LINE_ATTR);
      const off = line ? m.view.top + a.offset + a.scrollTop - m.scroller.scrollTop - line.top() : 0;
      if (Math.abs(off) >= 0.5) el.style.top = `${parseFloat(el.style.top) + off}px`;
    }
    markCovered();
  }).current;

  useEffect(() => {
    let timer = 0;
    let frame = 0;
    /** Since when a new piece is wanted (0: none is). */
    let wantedSince = 0;

    /** Whether the piece on the page is enough for what is on the screen. */
    const enough = (m: NonNullable<ReturnType<typeof measure>>): boolean => {
      const now = pieceNow.current;
      if (!now || !m.piece || !index.current) return false;
      if (atEnd(m)) return anchor.current === "end";
      if (m.top >= m.view.top - 1) {
        // The text goes on from the part above it.
        if (anchor.current !== "top") return false;
      } else if (m.piece.top > m.view.top - (now.from <= lineAtChar(index.current, from) ? 0 : PIECE_SPARE_PX)) return false;
      return now.to >= index.current.starts.length || m.bottom <= m.piece.bottom || m.piece.bottom >= m.view.bottom + PIECE_SPARE_PX;
    };
    /** The reader went to the very end (not the host's saved position cut
     *  short by a box that is too low). */
    const atEnd = (m: NonNullable<ReturnType<typeof measure>>): boolean => readerMoved() && m.bottom <= m.view.bottom + 2 && m.top < m.view.top;

    const show = (line: number, at: Anchor): void => {
      const next = pieceAt(index.current!, line, from);
      const now = pieceNow.current;
      anchor.current = at;
      if (now && now.from === next.from && now.to === next.to) return align();
      setPiece(next);
    };

    const make = (): void => {
      wantedSince = 0;
      const m = measure();
      if (!m) return;
      const screen = m.view.bottom - m.view.top;
      // Not near the screen: nothing to show yet.
      if (m.top > m.view.bottom + screen || m.bottom < m.view.top - screen || enough(m)) return;
      index.current ??= indexLines(text);
      const ix = index.current;
      if (m.top >= m.view.top - 1) return show(lineAtChar(ix, from), "top");
      if (atEnd(m)) return show(ix.starts.length - 1, "end");
      const held = (s: Spot): void => show(s.line - 1, { ...s, scrollTop: m.scroller.scrollTop });
      // Text on the screen now stays where it is.
      if (m.piece && m.piece.top <= m.view.top && m.piece.bottom > m.view.top) {
        const s = spotAt(pieceRef.current!, m.view.top, PIECE_LINE_ATTR);
        if (s) return held(s);
      }
      // Also when a piece was made for the top before the page was put back.
      const start = startSpot();
      if (start === "wait") return void (timer = window.setTimeout(make, START_RETRY_MS));
      if (start && start.line > lineAtChar(ix, from)) return held(start);
      // The same share of the text as of the box, as the read text is placed.
      const share = (m.view.top - m.top) / Math.max(1, m.height);
      held({ line: lineAtChar(ix, from + share * (text.length - from)) + 1, offset: 0 });
    };

    const moved = (): void => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const m = measure();
        if (!m) return;
        markCovered();
        // The piece is held by what is on the screen now, should it grow.
        if (typeof anchor.current === "object" && m.piece && m.piece.top <= m.view.top && m.piece.bottom > m.view.top) {
          const s = spotAt(pieceRef.current!, m.view.top, PIECE_LINE_ATTR);
          if (s) anchor.current = { ...s, scrollTop: m.scroller.scrollTop };
        }
        if (enough(m)) return;
        const now = performance.now();
        wantedSince ||= now;
        clearTimeout(timer);
        // Nothing shown yet, or the page was put back: at once.
        const wait = pieceNow.current && readerMoved() ? Math.min(PIECE_SETTLE_MS, Math.max(0, wantedSince + PIECE_LATEST_MS - now)) : 0;
        timer = window.setTimeout(make, wait);
      });
    };
    make();
    markCovered();
    document.addEventListener("scroll", moved, { passive: true, capture: true });
    window.addEventListener("resize", moved);
    return () => {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", moved, { capture: true });
      window.removeEventListener("resize", moved);
    };
  }, [text, from, align, markCovered, measure, readerMoved, startSpot]);

  // Another text (the file changed while it was read): the piece is made anew.
  const shownText = useRef(text);
  if (shownText.current !== text) {
    shownText.current = text;
    index.current = null;
    if (piece) setPiece(null);
  }

  // Before the paint, and again when something in it or above it grows (a
  // diagram, a picture, coloured code).
  useLayoutEffect(() => {
    const el = pieceRef.current;
    if (!piece || !el) return;
    align();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(align);
    ro.observe(el);
    const body = boxRef.current?.closest(".fv-mdx-body");
    if (body) ro.observe(body);
    return () => ro.disconnect();
  }, [piece, align]);

  useLayoutEffect(() => {
    handle.current = {
      seen: () => {
        const m = measure();
        const el = pieceRef.current;
        if (!m?.piece || !el || m.piece.bottom <= m.view.top || m.piece.top >= m.view.bottom) return null;
        const top = m.top <= m.view.top && m.piece.top <= m.view.top ? spotAt(el, m.view.top, PIECE_LINE_ATTR) : null;
        const first = top ?? spotAt(el, m.piece.top, PIECE_LINE_ATTR);
        const last = spotAt(el, Math.min(m.view.bottom, m.piece.bottom) - 2, PIECE_LINE_ATTR);
        return first && { top, from: first.line, to: Math.max(first.line, last?.line ?? 0) };
      },
    };
    return () => void (handle.current = null);
  }, [handle, measure]);

  return (
    <div ref={boxRef} {...attrs} className="fv-section-box fv-rest" style={{ height }}>
      <div className="fv-rest-wait" data-fv-find-skip="">
        <span role="status">
          {!failed && <i className="fv-spinner" aria-hidden="true" />}
          {failed ? "This part of the file could not be read." : "Loading this part of the file…"}
        </span>
      </div>
      {piece && (
        <div ref={pieceRef} {...{ [PIECE_ATTR]: "" }} className="fv-piece" inert data-fv-find-skip="">
          <InPiece.Provider value={true}>{node}</InPiece.Provider>
        </div>
      )}
    </div>
  );
}

import { type CSSProperties, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type ColourRuns, highlightRuns, scrollerOf } from "@filemark/mdx";
import { RAW_PART_ATTR, type RawPart, splitRaw, wrappedRows } from "../rawParts";
import { canPaint, paint } from "../rawColours";
import { lineAtTop } from "../lineAt";
import { boxOf, holdLine } from "./viewSwitch";

/** Parts this far outside the screen (in screens) are coloured too, so scrolling finds them ready. */
const NEAR = "100% 0px";
/** Parts coloured at the same time; the rest wait, and those scrolled past are never asked for. */
const AT_ONCE = 2;
/** The line at the top is noted once the scrolling has stopped for this long. */
const NOTE_MS = 100;
/** Colours kept for parts scrolled away from. */
const KEEP = 60;

/**
 * The raw view of a big file. All of its text is in the page, in parts that
 * the browser lays out only near the screen; the parts near the screen are
 * coloured by the highlighter's worker and painted over the text.
 */
export function RawParts({ content, lang, isDark, wrap }: { content: string; lang: string; isDark: boolean; wrap: boolean }) {
  const pre = useRef<HTMLPreElement>(null);
  const parts = useMemo(() => splitRaw(content.trimEnd().replace(/\r\n/g, "\n"), lang), [content, lang]);
  const cols = useColumns(pre, wrap, content);
  useColours(pre, parts, lang, isDark);

  return (
    <pre
      ref={pre}
      className={
        "m-0 p-4 font-mono text-[13px] leading-relaxed " +
        (wrap ? "whitespace-pre-wrap break-words" : "overflow-x-auto whitespace-pre")
      }
    >
      {parts.map((part, i) => (
        <Part key={i} part={part} rows={cols ? wrappedRows(part, cols) : null} />
      ))}
    </pre>
  );
}

/** `rows`: how many rows it takes when lines wrap (a guess), null when they don't. */
const Part = memo(function Part({ part, rows }: { part: RawPart; rows: number | null }) {
  // The size it has while it is not laid out. Not wrapped, the height is exact.
  // As wide as its longest line, or the browser would cut the line off.
  const style: CSSProperties =
    rows === null
      ? { contentVisibility: "auto", containIntrinsicSize: `${part.cols}ch calc(${part.lines} * 1lh)`, width: "max-content", minWidth: "100%" }
      : { contentVisibility: "auto", containIntrinsicSize: `auto calc(${rows} * 1lh)` };
  const mark = { [RAW_PART_ATTR]: part.line };
  if (!part.pieces) {
    return (
      <div {...mark} style={style}>
        {part.text}
      </div>
    );
  }
  // One very long line: its pieces side by side (one below the other when
  // wrapped), each laid out only near the screen.
  return (
    <div {...mark} style={rows === null ? { width: "max-content", minWidth: "100%" } : undefined}>
      {part.pieces.map((piece, i) => (
        <span
          key={i}
          style={{
            display: "inline-block",
            verticalAlign: "top",
            contentVisibility: "auto",
            ...(rows === null
              ? { containIntrinsicSize: `${piece.length}ch 1lh` }
              : { width: "100%", containIntrinsicSize: `auto calc(${wrappedRows({ ...part, pieces: [piece] }, Math.max(1, part.cols / rows))} * 1lh)` }),
          }}
        >
          {piece}
        </span>
      ))}
    </div>
  );
});

/**
 * How many characters fit in a row, while lines wrap; null when they don't.
 * When that changes (a window made narrower), so do the guessed heights of the
 * parts above the reader: the line at the top is kept.
 */
function useColumns(pre: React.RefObject<HTMLPreElement | null>, wrap: boolean, content: string): number | null {
  const [cols, setCols] = useState<number | null>(null);
  const text = useRef(content);
  text.current = content;
  useLayoutEffect(() => {
    const el = pre.current;
    if (!wrap || !el) return setCols(null);
    const box = boxOf(el);
    let shown: number | null = null;
    let line: number | null = null;
    let timer = 0;
    let release: (() => void) | undefined;
    const measure = (): void => {
      const css = getComputedStyle(el);
      const room = el.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
      const probe = document.createElement("canvas").getContext("2d");
      if (probe) probe.font = css.font;
      const char = probe?.measureText("0".repeat(100)).width ?? 0;
      if (!(room > 0 && char > 0)) return;
      const fit = Math.max(1, Math.floor((room * 100) / char));
      if (fit === shown) return;
      if (shown !== null && line !== null && box) {
        release?.();
        release = holdLine(box, line, () => text.current);
      }
      shown = fit;
      setCols(fit);
    };
    const onScroll = (): void => {
      clearTimeout(timer);
      timer = window.setTimeout(() => (line = box && box.scrollTop > 0 ? lineAtTop(box, text.current) : null), NOTE_MS);
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    box?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      resized.disconnect();
      clearTimeout(timer);
      release?.();
      box?.removeEventListener("scroll", onScroll);
    };
  }, [pre, wrap]);
  return wrap ? (cols ?? 80) : null;
}

/** Colours the parts near the screen, the newest in sight first, and takes the colours of the others away. */
function useColours(pre: React.RefObject<HTMLPreElement | null>, parts: RawPart[], lang: string, isDark: boolean): void {
  const kept = useRef(new Map<string, ColourRuns>());
  useLayoutEffect(() => {
    const el = pre.current;
    if (!el || lang === "text" || !canPaint()) return;
    const cache = kept.current;
    const indexes = new Map<Element, number>();
    const near = new Set<number>();
    const painted = new Map<number, () => void>();
    const asked = new Set<number>();
    let stopped = false;

    const show = (index: number, colours: ColourRuns, skip: number): void => {
      const text = el.children[index]?.firstChild;
      if (!(text instanceof Text)) return;
      el.style.color = colours.fg;
      painted.set(index, paint(text, colours, skip));
    };
    const next = (): void => {
      for (const index of [...near].reverse()) {
        if (stopped || asked.size >= AT_ONCE) return;
        if (painted.has(index) || asked.has(index)) continue;
        const { before, text } = parts[index]!;
        const key = `${isDark}:${before}${text}`;
        const known = cache.get(key);
        if (known) {
          // Newest last: the oldest go first.
          cache.delete(key);
          cache.set(key, known);
          show(index, known, before.length);
          continue;
        }
        asked.add(index);
        void highlightRuns(before + text, lang, isDark).then((colours) => {
          asked.delete(index);
          if (colours) {
            cache.set(key, colours);
            if (cache.size > KEEP) cache.delete(cache.keys().next().value!);
          }
          if (stopped) return;
          // No colours for it (took too long): stays plain, not asked again.
          if (!colours) painted.set(index, () => {});
          else if (near.has(index)) show(index, colours, before.length);
          next();
        });
      }
    };

    const watch = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const index = indexes.get(entry.target)!;
          near.delete(index);
          if (entry.isIntersecting) near.add(index);
          else {
            painted.get(index)?.();
            painted.delete(index);
          }
        }
        next();
      },
      { root: scrollerOf(el), rootMargin: NEAR },
    );
    [...el.children].forEach((child, i) => {
      if (!parts[i] || parts[i]!.pieces) return;
      indexes.set(child, i);
      watch.observe(child);
    });
    return () => {
      stopped = true;
      watch.disconnect();
      for (const off of painted.values()) off();
    };
  }, [pre, parts, lang, isDark]);
  // The colours belong to this view only.
  useEffect(() => {
    const cache = kept.current;
    return () => cache.clear();
  }, []);
}

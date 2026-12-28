/**
 * A long document, read off the page's thread and drawn by section.
 *
 * - The first part is read on the page at once (firstPart), so the first
 *   screen shows right away.
 * - A reader further down than that (a reload, a restart, a scroll before the
 *   read is done) is shown a small piece of the text around their place until
 *   then (UnreadRest).
 * - The reading worker reads the whole text (so references, footnotes,
 *   heading ids and lines are those of the whole file) and sends it back in
 *   sections of whole top-level blocks (readSections).
 * - A section is drawn shortly before it comes into view, one per frame, and
 *   stays drawn. Until then it is an empty box of about its height, holding
 *   its text hidden so the browser's own find in page finds it
 *   (`hidden="until-found"`). When a box above the screen is drawn, the text
 *   on screen is kept in place by this component (placeOf / keepPlace), not
 *   by the browser's scroll anchoring, which hosts may turn off and which
 *   cannot tell a reader's place from a jump in flight.
 * - Why each of these choices, with the numbers: BIG_FILES.md.
 * - Lookups (links, lines, saved places, find, print, copy, image export)
 *   draw what they need first: drawTo in @filemark/core, find in page through
 *   FIND_ROWS_EVENT.
 * - When the file changes (live reload), the page keeps showing the last
 *   version until the new one is read, then swaps it in with the same
 *   sections drawn, so the place being read stays.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import ReactMarkdown, { type Components } from "react-markdown";
import type { RootContent } from "hast";
import {
  DRAW_TO_EVENT,
  FIND_ROWS_ATTR,
  FIND_ROWS_EVENT,
  HEADINGS_EVENT,
  IDS_EVENT,
  READ_ATTR,
  READING_SIGN_ATTR,
  STALE_ATTR,
  SCROLL_CLAIM_EVENT,
  SECTION_ATTR,
  SECTIONS_ATTR,
  UNDRAWN_ATTR,
  type DrawRequest,
  type DrawTarget,
  type FileLinks,
  type FindRowsDetail,
  type BlockHeading,
  type SectionHeadings,
  type SectionIds,
  type StorageAdapter,
} from "@filemark/core";
import { firstPart } from "./firstPart";
import { keepRead, keptRead } from "./keptReads";
import { markdownPlugins } from "./pipeline";
import { urlTransformFor } from "./urlTransform";
import { readInWorker } from "./readClient";
import { frameOf, scrollerOf } from "./scroller";
import { toElements } from "./sectionElements";
import { findLine, spotAt, type Spot } from "./spot";
import { UnreadRest, type UnreadRestHandle } from "./UnreadRest";
import type { Heading, SectionInfo } from "./readProtocol";

/** From this many characters a document is read off the page and drawn by
 *  section; shorter ones are drawn whole, as they always were. */
export const SECTIONS_FROM_CHARS = 500_000;

/** Height of a box not drawn yet, per character, until drawn ones tell. */
const GUESS_PX_PER_CHAR = 0.5;
/** Sections this far above or below the screen (in screens) are drawn. */
const NEAR = "100%";
/** A scroll with no input from the reader just before it is a jump (a link,
 *  a line, a search hit), often smooth. While it moves, nothing is drawn:
 *  each draw moves the page and keeps the place (keepPlace), which stops a
 *  smooth scroll half-way, and the boxes it flies past need no drawing. The
 *  drawing waits until the page has not moved for SETTLE_MS. A reader's own
 *  scrolling (wheel, keys, the scroll bar) is drawn as it goes. */
const SETTLE_MS = 120;
const INPUT_MS = 400;

export interface SectionedProps {
  text: string;
  lineOffset: number;
  ownTags: ReadonlySet<string>;
  glossaryTerms: Map<string, string>;
  fileLinks?: FileLinks;
  components: Components;
  /** The headings of the whole document, once read. */
  onHeadings(h: Heading[]): void;
  /** After sections were drawn (the page has new headings). */
  onDrawn?(): void;
  /** Names the document across tabs and restarts (the file's id), so the
   *  reader's place in it is kept by block (see ReadingPlace). */
  placeKey?: string;
  /** Where that place is kept across restarts. */
  storage?: StorageAdapter;
}

/** One version of the document, read whole. */
interface Read {
  plan: SectionInfo[];
  nodes: RootContent[][];
  /** Each section's text as find in page reads it. */
  texts: string[];
  headings: Heading[];
}

/** Every id of a read file, made on the first ask. */
const idsOf = new WeakMap<Read, Set<string>>();

/** The text of a node, as its element's textContent reads it. */
function textOfNode(n: RootContent): string {
  if (n.type === "text") return n.value;
  return n.type === "element" ? n.children.map((c) => textOfNode(c as RootContent)).join("") : "";
}

/** The headings among the top-level blocks of a read file, made on the first
 *  ask. Blocks are its elements, as on the page (topBlocks). */
const headingsOf = new WeakMap<Read, BlockHeading[]>();
function blockHeadings(r: Read): BlockHeading[] {
  let out = headingsOf.get(r);
  if (out) return out;
  const blocks = r.nodes.flat().filter((n) => n.type === "element");
  const levelOf = (n: RootContent | undefined): number => (n?.type === "element" && /^h[1-6]$/.test(n.tagName) ? Number(n.tagName[1]) : 0);
  out = [];
  blocks.forEach((n, i) => {
    const level = levelOf(n);
    if (!level || n.type !== "element") return;
    const text = textOfNode(n).trim();
    const next = blocks[i + 1];
    const nextLevel = levelOf(next);
    out!.push({ key: n.properties?.id ? String(n.properties.id) : text, text, level, hasSection: next !== undefined && !(nextLevel && nextLevel <= level) });
  });
  headingsOf.set(r, out);
  return out;
}

/** The IntersectionObserver root: the window itself for the page's scroller. */
function rootOf(el: HTMLElement): HTMLElement | null {
  const s = scrollerOf(el);
  return s === document.scrollingElement ? null : s;
}

/** The scroll box a scroll event came from: the page's own scroll fires on
 *  `document`. */
function scrolled(e: Event): EventTarget | null {
  return e.target === document ? document.scrollingElement : e.target;
}

/** The section that holds the line (lines count as `data-line` does). */
function sectionOfLine(plan: SectionInfo[], line: number): number {
  let lo = 0;
  let hi = plan.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (plan[mid]!.lineFrom <= line) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The reader's place, kept through a draw. Drawing a section swaps a box of
 * estimated height for the real blocks, so everything below it moves; the
 * place is the first block (or box) at the top of the screen and how far it
 * was from that top, put back after the draw (keepPlace).
 *
 * The browser's own scroll anchoring does the same job most of the time, but
 * it picks its own anchor and gives up in cases we hit (the anchor itself is
 * the box being drawn; the whole version swapped on a live reload), which made
 * jumps land short. Doing it here makes the result exact; when the browser
 * already corrected, the difference measured here is 0 and nothing moves.
 * See BIG_FILES.md, "Keeping the place".
 */
interface Place {
  /** A drawn block, or a box not drawn yet. */
  el: Element;
  /** el's top, from the top of the screen. */
  top: number;
  /** el was a box not drawn yet (it may be drawn now). */
  wasBox: boolean;
  /** The section that holds el, and how far into it the top of the screen
   *  was (0 to 1): used when el was drawn or swapped. */
  section: number;
  into: number;
}

/** Top and height of a section on screen; a drawn one has no box of its own
 *  (`display: contents`), so it is the space from its first block to its
 *  last (blocksSpan). Not a Range over its contents: Chromium takes time
 *  that grows faster than the number of nodes for that, 37 s for a section
 *  of 1,900 headings (BIG_FILES.md, Findings). */
function sectionRect(sec: Element): { top: number; height: number } {
  if (sec.hasAttribute(UNDRAWN_ATTR)) return sec.getBoundingClientRect();
  const span = blocksSpan(sec);
  return span ? { top: span[0], height: span[1] - span[0] } : sec.getBoundingClientRect();
}

/** Top and bottom of a drawn section from its first and last block: cheap,
 *  unlike measuring all its text. */
function blocksSpan(sec: Element): [top: number, bottom: number] | null {
  const first = sec.firstElementChild;
  const last = sec.lastElementChild;
  return first && last ? [first.getBoundingClientRect().top, last.getBoundingClientRect().bottom] : null;
}

/**
 * The reader's place: the first drawn block on the screen. Only when no drawn
 * block is on it, the box not drawn yet at its top. A drawn block stays put
 * when boxes around it are drawn; a box does not (it becomes blocks of
 * another height), and a place inside one can only be kept as a share of it.
 */
function placeOf(box: HTMLElement, scroller: HTMLElement): Place | null {
  if (scroller.scrollTop <= 0) return null;
  const frame = frameOf(scroller);
  const view = frame.top;
  let fallback: Place | null = null;
  for (const sec of box.children) {
    const i = Number((sec as HTMLElement).dataset?.fvSection);
    if (!Number.isInteger(i)) continue;
    if (sec.hasAttribute(UNDRAWN_ATTR)) {
      const r = sec.getBoundingClientRect();
      if (r.bottom <= view) continue;
      if (r.top >= frame.bottom) break;
      fallback ??= { el: sec, top: r.top - view, wasBox: true, section: i, into: r.height > 0 ? (view - r.top) / r.height : 0 };
      continue;
    }
    const span = blocksSpan(sec);
    if (!span || span[1] <= view) continue;
    if (span[0] >= frame.bottom) break;
    for (const el of sec.children) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= view) continue;
      if (r.top >= frame.bottom) break;
      return { el, top: r.top - view, wasBox: false, section: i, into: span[1] > span[0] ? (view - span[0]) / (span[1] - span[0]) : 0 };
    }
  }
  return fallback;
}

function keepPlace(box: HTMLElement, scroller: HTMLElement, p: Place): void {
  const view = frameOf(scroller).top;
  const same = p.el.isConnected && box.contains(p.el) && p.wasBox === p.el.hasAttribute(UNDRAWN_ATTR);
  if (same) {
    scroller.scrollTop += p.el.getBoundingClientRect().top - view - p.top;
    return;
  }
  // The block is gone (a new version) or the box became blocks: the same
  // share of its section.
  const sec = box.querySelector(`[${SECTION_ATTR}="${p.section}"]`);
  if (!sec) return;
  const s = sectionRect(sec);
  scroller.scrollTop += s.top + Math.max(0, Math.min(1, p.into)) * s.height - view;
}

/** Before the read is done: whether the target is in the first part, which
 *  is all the page has then. */
function inFirstPart(box: HTMLElement, t: DrawTarget): boolean {
  if ("all" in t) return false;
  if ("node" in t) return true;
  if ("id" in t) return box.querySelector(`#${CSS.escape(t.id)}`) !== null;
  if ("line" in t) {
    const marks = box.querySelectorAll<HTMLElement>("[data-line]");
    const last = marks[marks.length - 1];
    return last !== undefined && t.line <= Number(last.dataset.lineEnd ?? last.dataset.line);
  }
  // A scroll position: in the first part when a screen from there ends
  // before the box that stands for the rest.
  const rest = box.querySelector(`[${SECTION_ATTR}="${REST}"]`);
  const scroller = scrollerOf(box);
  if (!rest || !scroller) return true;
  const origin = frameOf(scroller).top - scroller.scrollTop;
  return t.top + scroller.clientHeight <= rest.getBoundingClientRect().top - origin;
}

/** The element a target points at, once its section is drawn. */
function targetElement(box: HTMLElement, t: DrawTarget): HTMLElement | null {
  if ("id" in t) return box.querySelector<HTMLElement>(`#${CSS.escape(t.id)}`);
  if ("line" in t) {
    let best: HTMLElement | null = null;
    for (const el of box.querySelectorAll<HTMLElement>("[data-line]")) {
      if (Number(el.dataset.line) <= t.line) best = el;
      else break;
    }
    return best;
  }
  return null;
}

/**
 * Where the reader was in a document, by block: its line, and how far below
 * the top of the screen it was. The host keeps the place as a scroll position
 * and puts it back when the document shows again (a tab switch, a restart).
 * In a document drawn by section that position points at another line as soon
 * as a box not drawn yet gets another height than it had, so once the read is
 * done the block is put back where it was (BIG_FILES.md, "Coming back to a
 * tab"). `top` is the scroll position the host saved with it: only when the
 * host put back that very position is it this place.
 */
interface ReadingPlace extends Spot {
  top: number;
  /** The same place finer than a block (a table row, a line of code): what a
   *  piece of the text is laid out by when the block is longer than it. */
  at?: Spot;
}
const places = new Map<string, ReadingPlace>();
const PLACES_KEPT = 200;
/** Noted once the scrolling has stopped for this long. */
const PLACE_NOTE_MS = 250;
/** How long a place put back is held while the sections around it draw. */
const PLACE_HOLD_MS = 1500;
/** How long a kept read waits for the host to put back its place. */
const PLACE_WAIT_MS = 3000;
/** How often a place on a block not drawn yet is tried again. */
const PLACE_NOTE_TRIES = 20;
const placeStorageKey = (key: string): string => `${key}:reading-place`;
/** How long a piece of the text waits for the place kept in storage. */
const PLACE_LOAD_MS = 1000;
/** A block this far above the screen, of a place noted without its `at`:
 *  the line is guessed from about the height of a line. */
const FAR_ABOVE_PX = 3_000;
const LINE_PX = 24;
const isSpot = (v: unknown): v is Spot => typeof v === "object" && v !== null && ["line", "offset"].every((k) => typeof (v as Record<string, unknown>)[k] === "number");
const spotOf = (p: ReadingPlace): Spot => (isSpot(p.at) ? p.at : { line: p.line, offset: p.offset });
const isReadingPlace = (v: unknown): v is ReadingPlace =>
  typeof v === "object" && v !== null && ["top", "line", "offset"].every((k) => typeof (v as Record<string, unknown>)[k] === "number");

function keepReadingPlace(key: string, place: ReadingPlace | null, storage: StorageAdapter | undefined): void {
  places.delete(key);
  if (place) places.set(key, place);
  if (places.size > PLACES_KEPT) places.delete(places.keys().next().value!);
  void (place ? storage?.set(placeStorageKey(key), place) : storage?.delete(placeStorageKey(key)))?.catch(() => {});
}

/** The section number of the box that stands for the rest of the text
 *  before the read is done. */
const REST = -1;

/** The measured sections of documents shown before, so one shown again (a
 *  tab gone back to) is laid out as it was left: the host keeps the place as
 *  a scroll position, and with new guesses for the boxes not drawn yet that
 *  position would fall about a section higher each time (BIG_FILES.md,
 *  "Coming back to a tab"). Only numbers are kept, for a few documents. */
interface Geometry {
  width: number;
  sections: number;
  measured: Map<number, [px: number, chars: number]>;
}
const geometries = new Map<string, Geometry>();
const GEOMETRIES_KEPT = 20;

/** Tells documents apart without reading all of their text. */
function geometryKey(text: string): string {
  let h = 0;
  const step = Math.max(1, Math.floor(text.length / 4096));
  for (let i = 0; i < text.length; i += step) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return `${text.length}:${h}`;
}

function pxOf(measured: Map<number, [number, number]>): number | null {
  let px = 0;
  let chars = 0;
  for (const [h, c] of measured.values()) {
    px += h;
    chars += c;
  }
  return chars > 0 ? px / chars : null;
}

/** The reading options a read depends on, besides the text. */
function howRead(lineOffset: number, ownTags: ReadonlySet<string>, glossaryTerms: ReadonlyMap<string, string>, wikilinks: boolean): string {
  return JSON.stringify([lineOffset, [...ownTags], [...glossaryTerms], wikilinks]);
}

export function SectionedBody(p: SectionedProps) {
  const { text, lineOffset, ownTags, glossaryTerms, fileLinks, components, onHeadings, onDrawn, placeKey, storage } = p;
  const boxRef = useRef<HTMLDivElement>(null);
  const how = useMemo(() => howRead(lineOffset, ownTags, glossaryTerms, !!fileLinks), [lineOffset, ownTags, glossaryTerms, fileLinks]);
  // Read before and kept: drawn at once, as it was left.
  const [read, setRead] = useState<Read | null>(() => keptRead<Read>(text, how));
  const [drawn, setDrawn] = useState<ReadonlySet<number>>(() => new Set([0]));
  const [failed, setFailed] = useState<string | null>(null);
  /** A newer text is being read; the version on screen is the last one. */
  const [stale, setStale] = useState(false);
  const readRef = useRef(read);
  readRef.current = read;
  const drawnRef = useRef(drawn);
  drawnRef.current = drawn;
  const made = useRef(new Map<number, ReactNode>());
  const geometryAt = useMemo(() => geometryKey(text), [text]);
  const pxPerChar = useRef(GUESS_PX_PER_CHAR);
  /** The height per character the boxes are drawn with. It changes only
   *  together with a draw, whose place is kept (notePlace); a re-render from
   *  the host would otherwise resize every box above the reader unnoticed. */
  const boxPx = useRef(GUESS_PX_PER_CHAR);
  // Shown before: the box for the rest has the height it had then.
  const seeded = useRef(false);
  const seededMeasure = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    const g = geometries.get(geometryAt);
    const px = g && pxOf(g.measured);
    if (px) pxPerChar.current = boxPx.current = px;
  }
  /** Height and length of each drawn section, measured once. */
  const measured = useRef(new Map<number, [px: number, chars: number]>());
  if (!seededMeasure.current) {
    seededMeasure.current = true;
    // A kept read: its sections as measured when it was last shown.
    const g = read && geometries.get(geometryAt);
    if (g && read && g.sections === read.plan.length) measured.current = new Map(g.measured);
  }
  /** Sections near the screen, and the frame that draws the next one. */
  const near = useRef(new Set<number>());
  const frame = useRef(0);
  /** The page was scrolled to its very end before the last drawing. */
  const atEnd = useRef(false);
  /** Since when the reader has been at the very end (0: not there). */
  const endSince = useRef(0);
  const lastTop = useRef(0);
  /** Where this component itself last put the page to keep it at the end:
   *  the scroll that follows is not the reader reaching the end. */
  const ownTop = useRef(-1);
  const stickToEnd = useRef((scroller: HTMLElement) => {
    scroller.scrollTop = scroller.scrollHeight;
    ownTop.current = scroller.scrollTop;
  }).current;
  /** The reader's place before the last drawing (see Place). */
  const place = useRef<Place | null>(null);
  /** Notes where the reader is, just before the page changes. */
  const notePlace = useRef(() => {
    const box = boxRef.current;
    const scroller = box && scrollerOf(box);
    if (!box || !scroller) return;
    boxPx.current = pxPerChar.current;
    atEnd.current = scroller.scrollTop > 0 && scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
    place.current = atEnd.current ? null : placeOf(box, scroller);
  }).current;
  /** A lookup that came before the document was read: done once it is. */
  const pending = useRef<DrawTarget | null>(null);
  /** When the pending lookup was asked for. */
  const pendingAt = useRef(0);
  /** When the reader last moved the page themselves (or a jump claimed it). */
  const movedAt = useRef(0);
  /** When the reader last used the wheel, keys or pointer, and when the page
   *  last scrolled: together they tell a jump in flight (SETTLE_MS). */
  const inputAt = useRef(0);
  const scrolledAt = useRef(0);
  const settleTimer = useRef(0);
  /** The reader's place when this document was last shown (ReadingPlace). */
  const remembered = useRef<ReadingPlace | null>(placeKey ? (places.get(placeKey) ?? null) : null);
  /** The scroll position the host put the page at before the read. */
  const shownAt = useRef<number | null>(null);
  /** The place in storage was asked for and did not answer yet (until then). */
  const placeLoading = useRef(placeKey && storage ? performance.now() + PLACE_LOAD_MS : 0);
  /** The piece of the text shown in the rest before the read is done. */
  const rest = useRef<UnreadRestHandle | null>(null);
  /** The line at the top of the screen when the read came in: put back there
   *  in the same step that swaps the read text in. */
  const swap = useRef<{ place: ReadingPlace; placed: boolean } | null>(null);
  const callbacks = useRef({ onHeadings, onDrawn });
  callbacks.current = { onHeadings, onDrawn };

  // The first screen, read here at once.
  const firstText = useMemo(() => firstPart(text).drawn, [text]);
  const first = useMemo(
    () => ReactMarkdown({ ...markdownPlugins({ fileLinks, ownTags, lineOffset, glossaryTerms }), urlTransform: urlTransformFor(fileLinks), components, children: firstText }),
    [firstText, fileLinks, ownTags, lineOffset, glossaryTerms, components],
  );

  /** Before the read: the remembered place, when the host has put the page
   *  back at it and the reader has not moved since. The box for the rest is
   *  of a guessed height; when it is too short the page stops at its end. */
  const placeBefore = useRef((): ReadingPlace | null => {
    const back = remembered.current;
    const scroller = boxRef.current && scrollerOf(boxRef.current);
    if (!back || !scroller || movedAt.current !== 0) return null;
    const t = pending.current;
    if (t && !("top" in t)) return null;
    const top = t ? t.top : scroller.scrollTop;
    const cut = top > 0 && top < back.top && top + scroller.clientHeight >= scroller.scrollHeight - 2;
    return cut || Math.abs(top - back.top) < 2 ? back : null;
  }).current;
  /** The same as a line, for the piece shown there ("wait": not known yet). */
  const startSpot = useRef((): Spot | "wait" | null => {
    if (!remembered.current && performance.now() < placeLoading.current) return "wait";
    const back = placeBefore();
    if (!back) return null;
    // In the first part, which is lower once it is drawn in full: the page
    // is about to move to it (restoreEarly).
    if (inFirstPart(boxRef.current!, { line: spotOf(back).line })) return "wait";
    return !isSpot(back.at) && back.offset < -FAR_ABOVE_PX ? { line: back.line + Math.round(-back.offset / LINE_PX), offset: 0 } : spotOf(back);
  }).current;
  const readerMoved = useRef(() => movedAt.current !== 0).current;
  /** The drawn sections around a line. */
  const sectionsAt = useRef((r: Read | null, line: number): Element[] => {
    if (!r) return [...(boxRef.current?.querySelectorAll(`[${SECTION_ATTR}="0"]`) ?? [])];
    const i = sectionOfLine(r.plan, line);
    return [i - 1, i, i + 1].flatMap((j) => boxRef.current?.querySelector(`[${SECTION_ATTR}="${j}"]:not([${UNDRAWN_ATTR}])`) ?? []);
  }).current;

  // The whole text, read in the worker. The version on screen stays until
  // the new one is complete.
  useEffect(() => {
    setFailed(null);
    /** The first read is in: what is at the top of the screen stays there
     *  (swap), unless a jump is waiting. Gives the sections on the screen, so
     *  they are drawn in the same step and no box shows in between. */
    const beforeSwap = (next: Read): number[] => {
      if (!next.plan.length) return [];
      const t = pending.current;
      if (t && !("top" in t) && ("all" in t || movedAt.current <= pendingAt.current)) return [];
      const seen = rest.current?.seen() ?? null;
      const back = placeBefore();
      if (!back && atEnd.current) return [next.plan.length - 1];
      const box = boxRef.current;
      const scroller = box && scrollerOf(box);
      // In the first part: by its line too, not by its share of a section
      // that is not cut at the same place.
      const inFirst = (): Spot | null => (scroller && scroller.scrollTop > 0 ? (sectionsAt(null, 0).map((el) => spotAt(el, frameOf(scroller).top))[0] ?? null) : null);
      const spot = back ? spotOf(back) : (seen?.top ?? inFirst());
      if (spot) {
        pending.current = null;
        swap.current = { place: back ?? { top: 0, ...spot, at: spot }, placed: false };
      }
      const from = seen ? seen.from : spot?.line;
      const to = seen ? seen.to : spot?.line;
      const at = new Set<number>();
      if (spot) at.add(sectionOfLine(next.plan, spot.line));
      if (from !== undefined && to !== undefined) for (let i = sectionOfLine(next.plan, from); i <= sectionOfLine(next.plan, to); i++) at.add(i);
      return [...at];
    };
    /** Shows a finished read. */
    const take = (next: Read): void => {
      notePlace();
      const show = readRef.current ? [] : beforeSwap(next);
      made.current = new Map();
      // The same document shown before, as wide: its sections as measured then.
      const g = geometries.get(geometryAt);
      const width = boxRef.current?.parentElement?.clientWidth ?? 0;
      measured.current = g && g.width === width && g.sections === next.plan.length ? new Map(g.measured) : new Map();
      const px = pxOf(measured.current);
      if (px !== null) pxPerChar.current = boxPx.current = px;
      // The same sections stay drawn (those that are still there).
      const count = next.plan.length;
      setDrawn((d) => new Set([0, ...show, ...[...d].filter((i) => i < count)]));
      setRead(next);
      setStale(false);
      callbacks.current.onHeadings(next.headings);
    };
    const kept = keptRead<Read>(text, how);
    if (kept) {
      // Drawn from the start (useState): only the contents list is new.
      if (readRef.current === kept) callbacks.current.onHeadings(kept.headings);
      else take(kept);
      return;
    }
    setStale(readRef.current !== null);
    let next: Read | null = null;
    let arrived = 0;
    return readInWorker({ text, lineOffset, ownTags: [...ownTags], glossary: [...glossaryTerms], wikilinks: !!fileLinks }, (a) => {
      if (a.kind === "error") return setFailed(a.message);
      if (a.kind === "plan") {
        next = { plan: a.sections, headings: a.headings, nodes: new Array(a.sections.length), texts: new Array(a.sections.length) };
        arrived = 0;
        if (a.sections.length) return;
      } else if (next) {
        next.nodes[a.index] = a.nodes;
        next.texts[a.index] = a.text;
        if (++arrived < next.plan.length) return;
      }
      if (!next) return;
      keepRead(text, how, placeKey, next);
      take(next);
    });
  }, [text, how, lineOffset, ownTags, glossaryTerms, fileLinks, geometryAt, placeKey, notePlace, placeBefore]);

  // A new set of components (another host callback) draws every section again.
  useEffect(() => void (made.current = new Map()), [components]);

  /** Draws these sections before it returns (when it can: not while React
   *  is drawing). */
  const drawNow = useRef<(at: number[]) => void>(() => {});
  drawNow.current = (at) => {
    const add = at.filter((i) => !drawnRef.current.has(i));
    if (!add.length) return;
    notePlace();
    const update = (): void => setDrawn((d) => new Set([...d, ...add]));
    try {
      flushSync(update);
    } catch {
      update();
    }
  };

  /** The sections a lookup needs. */
  const sectionsFor = useRef((r: Read, t: DrawTarget): number[] => {
    if ("all" in t) return r.plan.map((_, i) => i);
    if ("id" in t) {
      const i = r.plan.findIndex((s) => s.ids.includes(t.id));
      return i < 0 ? [] : [i];
    }
    if ("node" in t) {
      const holder = (t.node instanceof Element ? t.node : t.node.parentElement)?.closest<HTMLElement>(`[${UNDRAWN_ATTR}]`);
      return holder ? [Number(holder.dataset.fvSection)] : [];
    }
    if ("line" in t) {
      const i = sectionOfLine(r.plan, t.line);
      // The next one too: a lookup may take the block after a blank line.
      return [i, i + 1].filter((j) => j < r.plan.length);
    }
    // A scroll position: the boxes on the screen there and a screen around.
    const box = boxRef.current;
    const scroller = box && scrollerOf(box);
    if (!box || !scroller) return [];
    const origin = frameOf(scroller).top - scroller.scrollTop;
    const from = t.top - scroller.clientHeight;
    const to = t.top + 2 * scroller.clientHeight;
    const out: number[] = [];
    for (const el of box.querySelectorAll<HTMLElement>(`[${UNDRAWN_ATTR}]`)) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom - origin >= from && rect.top - origin <= to) out.push(Number(el.dataset.fvSection));
    }
    return out;
  }).current;

  // Lookups: drawTo, find in page, the browser's find, print and copy.
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onDrawTo = (e: Event): void => {
      const request = (e as CustomEvent<DrawRequest>).detail;
      const t = request.target;
      const r = readRef.current;
      if (!r) {
        // In the first part: it is in the page already.
        if (inFirstPart(box, t)) return;
        // Not read yet: done when it is ("all" is never dropped for another).
        // The caller is told, so it does not take the nearest block instead.
        request.ready = false;
        if (!pending.current || !("all" in pending.current)) {
          pending.current = t;
          pendingAt.current = performance.now();
        }
        return;
      }
      drawNow.current(sectionsFor(r, t));
    };
    const onFindRows = (e: Event): void => {
      const r = readRef.current;
      if (!r) return;
      const detail = (e as CustomEvent<FindRowsDetail>).detail;
      detail.rows = r.texts.map((t) => t.split("\n"));
      detail.reveal = async (row) => {
        drawNow.current([row]);
        return box.querySelector(`[${SECTION_ATTR}="${row}"]:not([${UNDRAWN_ATTR}])`);
      };
    };
    // Every id of the file, drawn or not (sectionIds); not known before the read.
    const onIds = (e: Event): void => {
      const out = (e as CustomEvent<SectionIds>).detail;
      const r = readRef.current;
      if (!r) return void (out.known = false);
      let ids = idsOf.get(r);
      if (!ids) idsOf.set(r, (ids = new Set(r.plan.flatMap((p) => p.ids))));
      for (const id of ids) out.ids.add(id);
    };
    const onHeadingsAsked = (e: Event): void => {
      const out = (e as CustomEvent<SectionHeadings>).detail;
      const r = readRef.current;
      if (!r) return void (out.known = false);
      out.headings.push(...blockHeadings(r));
    };
    // The browser's find found text in a box not drawn yet.
    const onBeforeMatch = (e: Event): void => {
      const holder = (e.target as Element).closest<HTMLElement>(`[${UNDRAWN_ATTR}]`);
      if (!holder) return;
      const i = Number(holder.dataset.fvSection);
      drawNow.current([i]);
      box.querySelector(`[${SECTION_ATTR}="${i}"] > *`)?.scrollIntoView({ block: "start" });
    };
    const onPrint = (): void => {
      const r = readRef.current;
      if (r) drawNow.current(r.plan.map((_, i) => i));
    };
    // A copy of a part with sections not drawn yet draws them first, so it
    // copies what the reader sees there.
    const onCopy = (): void => {
      const sel = document.getSelection();
      if (!sel?.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (!range.intersectsNode(box)) return;
      const at: number[] = [];
      for (const el of box.querySelectorAll<HTMLElement>(`[${UNDRAWN_ATTR}]`)) if (range.intersectsNode(el)) at.push(Number(el.dataset.fvSection));
      drawNow.current(at);
    };
    // A task box in the last version does nothing while the new one is read
    // (see STALE_ATTR): the click is stopped before the host's own handlers.
    const onClick = (e: Event): void => {
      const t = e.target as HTMLElement;
      if (!box.hasAttribute(STALE_ATTR) || !(t instanceof HTMLInputElement) || t.type !== "checkbox") return;
      e.preventDefault();
      e.stopPropagation();
    };
    // A link to a place in this file (`#heading`, a footnote) in a part not
    // drawn yet: the browser's own jump would find nothing. The part is drawn
    // now, so that jump (or the host's) finds it; before the read is done the
    // place is gone to once it is (the pending lookup above).
    const onLink = (e: Event): void => {
      const a = (e.target as Element | null)?.closest?.("a[href^='#']");
      const href = a?.getAttribute("href");
      if (!a || !href || href.length < 2 || !box.contains(a)) return;
      let id: string;
      try {
        id = decodeURIComponent(href.slice(1));
      } catch {
        return;
      }
      if (box.querySelector(`#${CSS.escape(id)}`)) return;
      const r = readRef.current;
      if (r) return drawNow.current(sectionsFor(r, { id }));
      if (pending.current && "all" in pending.current) return;
      pending.current = { id };
      pendingAt.current = performance.now();
    };
    // Listened for on the document: the scroll box may not be known (or may
    // change) when this runs; each event is checked against the current one.
    let known: HTMLElement | null = null;
    const scrollerNow = (): HTMLElement | null => (known?.contains(box) ? known : (known = scrollerOf(box)));
    const onMove = (e: Event): void => {
      // Keys scroll the page wherever the focus is; the rest must be on it.
      if (e.type !== "keydown" && !scrollerNow()?.contains(e.target as Node)) return;
      movedAt.current = performance.now();
      if (e.type !== SCROLL_CLAIM_EVENT) inputAt.current = movedAt.current;
      endSince.current = 0;
    };
    const onScroll = (e: Event): void => {
      const scroller = scrollerNow();
      if (!scroller || scrolled(e) !== scroller) return;
      scrolledAt.current = performance.now();
      // Scrolled up: the reader (or a jump) left the end.
      const top = scroller.scrollTop;
      // Our own move to the end (a drawing grew the page) says nothing about
      // the reader; a jump that starts from there (contents, a link) must not
      // be pulled back to the end by it.
      if (ownTop.current >= 0 && Math.abs(top - ownTop.current) < 1) {
        ownTop.current = -1;
        lastTop.current = top;
        return;
      }
      ownTop.current = -1;
      // Reached the end (a jump there, the scroll bar dragged down): stay
      // there while the page grows below, until the reader leaves it.
      if (top > 0 && top + scroller.clientHeight >= scroller.scrollHeight - 2) endSince.current ||= performance.now();
      else if (top < lastTop.current - 1) endSince.current = 0;
      lastTop.current = top;
    };
    box.addEventListener(DRAW_TO_EVENT, onDrawTo);
    box.addEventListener("click", onClick, true);
    box.addEventListener("click", onLink);
    box.addEventListener(FIND_ROWS_EVENT, onFindRows);
    box.addEventListener(IDS_EVENT, onIds);
    box.addEventListener(HEADINGS_EVENT, onHeadingsAsked);
    box.addEventListener("beforematch", onBeforeMatch, true);
    window.addEventListener("beforeprint", onPrint);
    document.addEventListener("copy", onCopy, true);
    const moves = ["wheel", "touchstart", "keydown", "pointerdown", SCROLL_CLAIM_EVENT] as const;
    for (const m of moves) document.addEventListener(m, onMove, { passive: true, capture: true });
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      box.removeEventListener(DRAW_TO_EVENT, onDrawTo);
      box.removeEventListener("click", onClick, true);
      box.removeEventListener("click", onLink);
      box.removeEventListener(FIND_ROWS_EVENT, onFindRows);
      box.removeEventListener(IDS_EVENT, onIds);
      box.removeEventListener(HEADINGS_EVENT, onHeadingsAsked);
      box.removeEventListener("beforematch", onBeforeMatch, true);
      window.removeEventListener("beforeprint", onPrint);
      document.removeEventListener("copy", onCopy, true);
      for (const m of moves) document.removeEventListener(m, onMove, { capture: true });
      document.removeEventListener("scroll", onScroll, { capture: true });
      clearTimeout(settleTimer.current);
    };
  }, [sectionsFor]);

  /** The host is to put back a remembered position (ReadingPlace) of a
   *  document whose read was kept: until then the page may show another
   *  place, which is not noted. Ends with the restore, a move by the reader,
   *  or PLACE_WAIT_MS. */
  const awaitHost = useRef(0);
  /** Puts the block of a remembered place back where it was. */
  const restorePlace = useRef((place: ReadingPlace): void => {
    const box = boxRef.current;
    const r = readRef.current;
    if (!box) return;
    awaitHost.current = 0;
    const target: DrawTarget = { line: spotOf(place).line };
    if (r) drawNow.current(sectionsFor(r, target));
    const since = movedAt.current;
    requestAnimationFrame(() => {
      const scroller = scrollerOf(box);
      if (movedAt.current !== since || !scroller) return;
      // Ends the host's pinning of the old scroll position.
      scroller.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
      // Held there for a moment: the sections drawn next to it right after
      // the read get their real heights, and each would move it a little.
      const mine = movedAt.current;
      const spot = spotOf(place);
      let found = findLine(sectionsAt(r, spot.line), spot.line);
      const until = performance.now() + PLACE_HOLD_MS;
      const hold = (): void => {
        if (movedAt.current !== mine || !box.isConnected) return;
        if (!isSpot(place.at)) {
          // The first block that starts at that line, as placeOf took it (a
          // list and its first item start at the same line).
          const el = box.querySelector<HTMLElement>(`[data-line="${place.line}"]`) ?? targetElement(box, target);
          found = el && { el, top: () => el.getBoundingClientRect().top };
        } else if (!found?.el.isConnected) found = findLine(sectionsAt(readRef.current ?? r, spot.line), spot.line);
        const off = found ? found.top() - frameOf(scroller).top - spot.offset : 0;
        if (Math.abs(off) >= 1) scroller.scrollTop += off;
        if (performance.now() < until) requestAnimationFrame(hold);
      };
      hold();
    });
  });

  /** Before the read: a remembered place in the first part, which is on the
   *  page already. */
  const restoreEarly = useRef((): void => {
    const box = boxRef.current;
    if (readRef.current || !box) return;
    const back = placeBefore();
    if (back && inFirstPart(box, { line: spotOf(back).line })) restorePlace.current(back);
  }).current;

  // A lookup that waited for the read: its sections now, then its place,
  // unless the reader has moved the page since it was asked for. A saved
  // place restored on open, then a jump to the end before the read was done,
  // must end at the end (BIG_FILES.md, "Keeping the place").
  useEffect(() => {
    const box = boxRef.current;
    if (!read || !box) return;
    const swapped = swap.current;
    swap.current = null;
    if (swapped) return restorePlace.current(swapped.place);
    const t = pending.current;
    pending.current = null;
    // The host put back the scroll position the reader left this document at
    // (a tab shown again, history, a reload, a restart): the block that was
    // there goes back where it was (ReadingPlace). The host asks with drawTo,
    // or, when it set the position before this body listened, it is the
    // position the page had before the read, with nothing moved since.
    const back = remembered.current;
    const asked = t ? ("top" in t ? t.top : null) : movedAt.current === 0 ? shownAt.current : null;
    const place = back && asked !== null && Math.abs(asked - back.top) < 2 ? back : null;
    if (!t && !place) return;
    if (t && !("all" in t) && movedAt.current > pendingAt.current) return;
    const since = movedAt.current;
    const target: DrawTarget = place ? { line: place.line } : t!;
    if (place) return restorePlace.current(place);
    drawNow.current(sectionsFor(read, target));
    requestAnimationFrame(() => {
      if (movedAt.current !== since) return;
      const scroller = scrollerOf(box);
      if ("top" in target) {
        if (scroller) scroller.scrollTop = target.top;
        return;
      }
      targetElement(box, target)?.scrollIntoView({ block: "start" });
    });
  }, [read, sectionsFor]);

  // The place kept across a restart: in the host's storage.
  useEffect(() => {
    placeLoading.current = 0;
    if (!placeKey || !storage || remembered.current) return;
    let live = true;
    placeLoading.current = performance.now() + PLACE_LOAD_MS;
    storage
      .get(placeStorageKey(placeKey))
      .then((v) => {
        if (!live || remembered.current || !isReadingPlace(v)) return;
        remembered.current = v;
        restoreEarly();
      })
      .catch(() => {})
      .finally(() => void (live && (placeLoading.current = 0)));
    return () => void (live = false);
  }, [placeKey, storage, restoreEarly]);

  // Notes the reader's place by block once the scrolling stops. Only with the
  // whole file read: before that the host's own restore is still going on.
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !placeKey) return;
    let timer = 0;
    let tries = 0;
    const waitingForHost = (): boolean => awaitHost.current > 0 && movedAt.current === 0 && performance.now() < awaitHost.current;
    // Before the read: where the host put the page (ReadingPlace).
    shownAt.current = scrollerOf(box)?.scrollTop ?? null;
    restoreEarly();
    // A kept read is drawn from the start, before the host puts the page
    // back: the place is restored when it does (onScroll).
    if (readRef.current && remembered.current && movedAt.current === 0) {
      awaitHost.current = performance.now() + PLACE_WAIT_MS;
      const back = remembered.current;
      if (shownAt.current !== null && Math.abs(shownAt.current - back.top) < 2) restorePlace.current(back);
    }
    const note = (): void => {
      const scroller = scrollerOf(box);
      if (!scroller || !readRef.current || scroller.clientHeight === 0 || !box.isConnected) return;
      if (waitingForHost()) return;
      if (scroller.scrollTop <= 0) return keepReadingPlace(placeKey, (remembered.current = null), storage);
      const at = placeOf(box, scroller);
      // The block at the top is not drawn yet (a jump that just landed):
      // noted once it is.
      if (at?.wasBox) {
        if (tries++ < PLACE_NOTE_TRIES) timer = window.setTimeout(note, PLACE_NOTE_MS);
        return;
      }
      const el = !at ? null : (at.el as HTMLElement).dataset?.line ? (at.el as HTMLElement) : at.el.querySelector<HTMLElement>("[data-line]");
      const line = el ? Number(el.dataset.line) : NaN;
      if (!el || !Number.isFinite(line)) return;
      const offset = el.getBoundingClientRect().top - frameOf(scroller).top;
      const fine = spotAt(at!.el, frameOf(scroller).top);
      keepReadingPlace(placeKey, (remembered.current = { top: scroller.scrollTop, line, offset, ...(fine && { at: fine }) }), storage);
    };
    const onScroll = (e: Event): void => {
      const scroller = scrollerOf(box);
      if (!scroller || scrolled(e) !== scroller) return;
      if (!readRef.current) {
        if (movedAt.current === 0) shownAt.current = scroller.scrollTop;
        restoreEarly();
        return;
      }
      const back = remembered.current;
      if (waitingForHost() && back && Math.abs(scroller.scrollTop - back.top) < 2) restorePlace.current(back);
      clearTimeout(timer);
      tries = 0;
      timer = window.setTimeout(note, PLACE_NOTE_MS);
    };
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      clearTimeout(timer);
      document.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [placeKey, storage, restoreEarly]);

  // Draws the first near section that is not drawn yet; one per frame, so
  // the page never waits long.
  const pump = useRef<() => void>(() => {});
  pump.current = () => {
    if (frame.current) return;
    const ready = [...near.current].filter((i) => !drawnRef.current.has(i));
    if (!ready.length) return;
    const now = performance.now();
    if (now - scrolledAt.current < SETTLE_MS && now - inputAt.current > INPUT_MS) {
      // A jump in flight: draw once it has landed.
      clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(() => pump.current(), SETTLE_MS);
      return;
    }
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      const i = Math.min(...ready);
      near.current.delete(i);
      notePlace();
      setDrawn((d) => new Set(d).add(i));
    });
  };

  // A reader at the very end stays there while the page below grows by
  // itself (a code block coloured, a diagram drawn, an image loaded), until
  // they move: the end is where they asked to be.
  useEffect(() => {
    const body = boxRef.current?.parentElement;
    if (!body || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      const scroller = boxRef.current && scrollerOf(boxRef.current);
      if (scroller && endSince.current) stickToEnd(scroller);
    });
    ro.observe(body);
    return () => ro.disconnect();
  }, []);

  // Which sections are near the screen. Boxes not drawn yet are watched; a
  // drawn section has no box of its own and leaves the set.
  useEffect(() => {
    const box = boxRef.current;
    if (!read || !box) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = Number((e.target as HTMLElement).dataset.fvSection);
          if (e.isIntersecting && !drawnRef.current.has(i)) near.current.add(i);
          else near.current.delete(i);
        }
        pump.current();
      },
      { root: rootOf(box), rootMargin: `${NEAR} 0px ${NEAR} 0px` },
    );
    for (const el of box.querySelectorAll(`[${UNDRAWN_ATTR}]`)) io.observe(el);
    return () => {
      io.disconnect();
      near.current.clear();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [read]);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box || !read) return;
    // Newly drawn sections tell how tall a character is, for the boxes not
    // drawn yet.
    for (const i of drawn) {
      if (measured.current.has(i)) continue;
      const el = box.querySelector(`[${SECTION_ATTR}="${i}"]`);
      const s = read.plan[i];
      if (!el || !s) continue;
      measured.current.set(i, [sectionRect(el).height, s.to - s.from]);
    }
    const px = pxOf(measured.current);
    if (px !== null) pxPerChar.current = px;
    geometries.delete(geometryAt);
    geometries.set(geometryAt, { width: box.parentElement?.clientWidth ?? 0, sections: read.plan.length, measured: measured.current });
    if (geometries.size > GEOMETRIES_KEPT) geometries.delete(geometries.keys().next().value!);
    // A reader at the very end (the scroll bar dragged down) stays there;
    // anyone else stays at the same block.
    const scroller = scrollerOf(box);
    const p = place.current;
    if (p?.section === REST && !p.el.isConnected) {
      // The reader was in the box that stood for the rest before the read:
      // the same character of the text, in the section that now holds it.
      const at = firstText.length + p.into * (text.length - firstText.length);
      const i = Math.max(0, read.plan.findIndex((s) => s.to > at));
      const s = read.plan[i]!;
      p.section = i;
      p.into = (at - s.from) / Math.max(1, s.to - s.from);
    }
    const now = swap.current;
    const spot = now && !now.placed ? spotOf(now.place) : null;
    const found = spot && findLine(sectionsAt(read, spot.line), spot.line);
    if (scroller && spot && found) {
      // The first read: the line the reader was at, back where it was.
      now!.placed = true;
      endSince.current = 0;
      scroller.scrollTop += found.top() - frameOf(scroller).top - spot.offset;
      // The host stops putting the page at its saved position.
      scroller.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
    } else if (scroller && (atEnd.current || endSince.current)) stickToEnd(scroller);
    else if (scroller && p) keepPlace(box, scroller, p);
    atEnd.current = false;
    place.current = null;
  }, [read, drawn, geometryAt]);

  // After a draw or a new version: the next near section, and the host hears
  // of the new headings.
  useEffect(() => {
    pump.current();
    callbacks.current.onDrawn?.();
  }, [drawn, read]);

  const sections = (): ReactNode => {
    if (!read) {
      // The first part, and a box of about the height of the rest, so the
      // scroll bar is that of the whole document from the start: a jump to
      // the end goes to the real end once the read is done (atEnd), and a
      // reader at the bottom of the first part is not taken there.
      return [
        <div key={0} {...{ [SECTION_ATTR]: 0 }} className="fv-section">
          {first}
        </div>,
        text.length > firstText.length && (
          <UnreadRest
            key={REST}
            attrs={{ [SECTION_ATTR]: REST, [UNDRAWN_ATTR]: "" }}
            height={Math.round((text.length - firstText.length) * boxPx.current)}
            text={text}
            from={firstText.length}
            lineOffset={lineOffset}
            ownTags={ownTags}
            glossaryTerms={glossaryTerms}
            fileLinks={fileLinks}
            components={components}
            failed={failed !== null}
            startSpot={startSpot}
            readerMoved={readerMoved}
            handle={rest}
          />
        ),
      ];
    }
    return read.plan.map((s, i) => {
      if (!drawn.has(i)) {
        return (
          <div
            key={i}
            {...{ [SECTION_ATTR]: i, [UNDRAWN_ATTR]: "" }}
            className="fv-section-box"
            style={{ height: Math.max(20, Math.round(measured.current.get(i)?.[0] ?? (s.to - s.from) * boxPx.current)) }}
          >
            {/* Found by the browser's find in page; drawn when it is. */}
            <div ref={(el) => el?.setAttribute("hidden", "until-found")}>{read.texts[i]}</div>
          </div>
        );
      }
      let el = made.current.get(i);
      if (el === undefined) {
        el = toElements(read.nodes[i]!, components, fileLinks);
        made.current.set(i, el);
      }
      return (
        <div key={i} {...{ [SECTION_ATTR]: i }} className="fv-section">
          {el}
        </div>
      );
    });
  };

  return (
    // FIND_ROWS_ATTR: once read, find in page counts every section from its
    // text, drawn or not (FIND_ROWS_EVENT). READ_ATTR: the whole file is read (export waits for it).
    <div ref={boxRef} {...{ [SECTIONS_ATTR]: "" }} className="fv-sections" {...(read && { [FIND_ROWS_ATTR]: "", [READ_ATTR]: "" })} {...(stale && { [STALE_ATTR]: "", "aria-busy": true })}>
      {/* The sign while the file is read, kept near the top of the screen
          where the reader looks: until then only part of the file is there,
          or the version shown is the one before a change. Not text of the
          document, and it takes no room. */}
      {!failed && (!read || stale) && (
        <div {...{ [READING_SIGN_ATTR]: "" }} className="fv-reading-sign" data-fv-find-skip="">
          <span role="status">
            <i className="fv-spinner" aria-hidden="true" />
            {stale ? "Showing the earlier version while the new one loads…" : "Loading the rest of this file…"}
          </span>
        </div>
      )}
      {sections()}
      {failed && <p role="note">This document could not be read in full: {failed}</p>}
    </div>
  );
}

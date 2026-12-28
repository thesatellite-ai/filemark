import { create } from "zustand";
import { FIND_OPEN_ATTR, FIND_OPEN_EVENT, READ_ATTR, SCROLL_CLAIM_EVENT, STALE_ATTR, stillReading, whenRead } from "@filemark/core";
import { useLibrary } from "@/app/store";
import { PLAIN, type MatchOptions } from "../../../shared/textMatch";
import type { MatchAnswer, MatchJob } from "./matchWorker";
import { revealFolded } from "../reading";
import { boxOf, collectText, FOLD_HIDDEN, lastAtOrBefore, liveRange, nodeAt, rangeOf, tableAt, type PageText, type RowTable } from "./pageText";

/** More than this many are not counted: the page would only get slow. */
const MAX_MATCHES = 100_000;
/** A regular expression that runs longer on the page's text is stopped. */
const MATCH_TIMEOUT_MS = 2000;
/** Waits for a live reload or a redraw to settle before searching again. */
const REFRESH_MS = 150;
const TYPING_MS = 60;

export interface FindState {
  open: boolean;
  query: string;
  options: MatchOptions;
  count: number;
  /** 0-based; -1 when there is none. */
  current: number;
  truncated: boolean;
  /** A long file is still being read: more matches may come (stillReading). */
  loading: boolean;
  error: string | null;
  /** Put the cursor in the field (⌘F), not when the search panel or the
   *  command line opens the bar. */
  wantFocus: boolean;
  /** Where the matches are, 0 to 1 from the top, for the scroll bar. */
  marks: number[];
}

export const useFind = create<FindState>(() => ({
  open: false,
  query: "",
  options: PLAIN,
  count: 0,
  current: -1,
  truncated: false,
  loading: false,
  error: null,
  wantFocus: false,
  marks: [],
}));

/** A match the user can go to. */
interface Match {
  start: number;
  end: number;
  /** Null for a row of a table that is not drawn now. */
  range: StaticRange | null;
}

let page: PageText | null = null;
let matches: Match[] = [];
let shownFile: string | null = null;
/** The active pane's box the matches were found in. Side by side, the other
 *  pane is never searched, painted or scrolled. */
let shownRoot: HTMLElement | null = null;
let runId = 0;
let jobId = 0;
/** The current match when it is in a table row drawn just for it. */
let rowRange: StaticRange | null = null;

/** Only the active pane's box carries it; the other pane's is a pane box. */
const ACTIVE_BOX = "data-fv-viewer-scroll";
export const viewerRoot = (): HTMLElement | null => document.querySelector<HTMLElement>(`[${ACTIVE_BOX}]`);

// ---- matching, in a worker ------------------------------------------------

let worker: Worker | null = null;
const waiting = new Map<number, (answer: MatchAnswer) => void>();

function matcher(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./matchWorker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<MatchAnswer>) => {
    waiting.get(e.data.id)?.(e.data);
    waiting.delete(e.data.id);
  };
  return worker;
}

/** Ends the worker, which stops an expression that runs without end. */
function stopMatcher(): void {
  worker?.terminate();
  worker = null;
  for (const [id, answer] of waiting) answer({ id, ok: false, error: "The search was stopped." });
  waiting.clear();
}

function match(job: MatchJob): Promise<MatchAnswer> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      waiting.delete(job.id);
      stopMatcher();
      resolve({ id: job.id, ok: false, error: "This regular expression takes too long on this page. Some, like (a+)+$, try without end: make it simpler." });
    }, MATCH_TIMEOUT_MS);
    waiting.set(job.id, (answer) => {
      window.clearTimeout(timer);
      resolve(answer);
    });
    matcher().postMessage(job);
  });
}

// ---- painting -------------------------------------------------------------

function paint(all: AbstractRange[], current: AbstractRange | null): void {
  // Added one by one: spreading tens of thousands of ranges into the
  // constructor overflows the call stack.
  const painted = new Highlight();
  for (const range of all) painted.add(range);
  CSS.highlights.set("fv-find", painted);
  if (current) CSS.highlights.set("fv-find-current", new Highlight(current));
  else CSS.highlights.delete("fv-find-current");
}

function clearPaint(): void {
  CSS.highlights.delete("fv-find");
  CSS.highlights.delete("fv-find-current");
}

/** What shows in place of folded text: its closed <details>, or the heading
 *  whose section is folded. */
function foldedBox(el: Element | null, root: HTMLElement): Element {
  const details = el?.closest("details");
  if (details) return details;
  let block = el?.closest(`[${FOLD_HIDDEN}]`) ?? null;
  while (block?.hasAttribute(FOLD_HIDDEN)) block = block.previousElementSibling;
  return block ?? root;
}

/** Where each match is, as parts of the page's height; one per pixel row. */
function computeMarks(root: HTMLElement, ranges: (StaticRange | Element)[]): number[] {
  const box = root.getBoundingClientRect();
  const height = root.scrollHeight;
  if (!height) return [];
  const seen = new Set<number>();
  for (const r of ranges) {
    let rect = r instanceof StaticRange ? boxOf(r) : r.getBoundingClientRect();
    // Folded text has no box: use what holds it.
    if (!rect.height && r instanceof StaticRange) rect = foldedBox(r.startContainer.parentElement, root).getBoundingClientRect();
    seen.add(Math.round(((rect.top - box.top + root.scrollTop) / height) * 1000) / 1000);
  }
  return [...seen].sort((a, b) => a - b);
}

// ---- searching ------------------------------------------------------------

type Why =
  /** The text or options changed: go to the first match from the top of the view. */
  | "typing"
  /** The page changed under the search: stay near the match you were at. */
  | "refresh"
  /** The other pane became the active one with the same file: count it, keep its scroll. */
  | "pane";

let opened = new WeakSet<Element>();

/** Opens folded parts that are not in the page at all (a JSON tree). */
async function openFolded(root: Element): Promise<void> {
  const fresh = [...root.querySelectorAll(`[${FIND_OPEN_ATTR}]`)].filter((el) => !opened.has(el));
  if (!fresh.length) return;
  for (const el of fresh) {
    opened.add(el);
    el.dispatchEvent(new CustomEvent(FIND_OPEN_EVENT));
  }
  await frames(2);
}

const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    const step = (left: number): void => void (left ? requestAnimationFrame(() => step(left - 1)) : resolve());
    step(n);
  });

async function search(why: Why): Promise<void> {
  const id = ++runId;
  const { query, options, open } = useFind.getState();
  const root = viewerRoot();
  if (!open || !query || !root) {
    page = null;
    matches = [];
    clearPaint();
    useFind.setState({ count: 0, current: -1, truncated: false, loading: false, error: null, marks: [] });
    return;
  }
  const before = matches[useFind.getState().current];
  const file = useLibrary.getState().activeFileId;
  // Another file, or the other pane became the active one (it may show the
  // same file): its own matches, from the first one in view.
  if (file !== shownFile || root !== shownRoot) {
    const onlyPane = file === shownFile && shownRoot !== null;
    shownFile = file;
    if (root !== shownRoot) {
      if (shownRoot) resize?.unobserve(shownRoot);
      resize?.observe(root);
    }
    shownRoot = root;
    why = onlyPane ? "pane" : "typing";
  }
  await openFolded(root);
  if (id !== runId) return;
  const text = collectText(root);
  const answer = await match({ id: ++jobId, text: text.text, query, options, max: MAX_MATCHES });
  if (id !== runId) return;
  if (!answer.ok) {
    page = null;
    matches = [];
    clearPaint();
    useFind.setState({ count: 0, current: -1, truncated: false, error: answer.error, marks: [] });
    return;
  }
  page = text;
  const counted: Match[] = [];
  const painted: StaticRange[] = [];
  for (let i = 0; i < answer.spans.length; i += 2) {
    const start = answer.spans[i]!;
    const end = answer.spans[i + 1]!;
    const range = rangeOf(text, start, end);
    if (range) painted.push(range);
    // Rows a table draws now are only painted; its data counts them.
    if (range && text.paintOnly[nodeAt(text, start)]) continue;
    counted.push({ start, end, range });
  }
  matches = counted;
  let current = -1;
  if (counted.length) {
    if (why === "refresh" && before) {
      // The first match at or after where you were.
      const at = counted.findIndex((m) => m.start >= before.start);
      current = at < 0 ? counted.length - 1 : at;
    } else current = firstInView(root);
  }
  if (counted[current]?.start !== before?.start) rowRange = null;
  paint(painted, counted[current]?.range ?? (rowRange?.startContainer.isConnected ? rowRange : null));
  useFind.setState({ count: counted.length, current, truncated: answer.truncated, loading: stillReading(root), error: null });
  if (why === "typing" && current >= 0) await show(current, false);
  scheduleMarks();
}

/** The first match at or below the top of the view, else the first one. */
function firstInView(root: HTMLElement): number {
  const top = root.getBoundingClientRect().top;
  // Matches are in page order, so their tops mostly rise: halve the list.
  let lo = 0;
  let hi = matches.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = matches[mid]!.range;
    const rect = r && boxOf(r);
    if (rect && rect.height && rect.bottom >= top) {
      found = mid;
      hi = mid - 1;
    } else lo = mid + 1;
  }
  return found < 0 ? 0 : found;
}

let marksTimer = 0;
function scheduleMarks(): void {
  window.clearTimeout(marksTimer);
  marksTimer = window.setTimeout(() => {
    const root = viewerRoot();
    if (!root || !page) return useFind.setState({ marks: [] });
    const where = matches.map((m) => m.range ?? tableElement(m.start) ?? root);
    useFind.setState({ marks: computeMarks(root, where) });
  }, 50);
}

function tableElement(offset: number): Element | null {
  const table = page && tableAt(page, offset);
  if (!table || !page) return null;
  // Its painted rows are in the page; any of them stands for the table.
  const node = page.nodes.find((_, i) => page!.paintOnly[i]);
  return node?.parentElement ?? null;
}

/** Brings match `index` into view: opens what folds it, draws its row, then
 *  scrolls the viewer (and any box inside it) just enough. */
async function show(index: number, center: boolean): Promise<void> {
  const root = viewerRoot();
  const m = matches[index];
  if (!root || !m || !page) return;
  rowRange = null;
  const range = m.range ?? (rowRange = await revealRow(m, page));
  if (!range) return;
  revealFolded(range.startContainer);
  for (let el = range.startContainer.parentElement; el && el !== root; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement && !el.open) el.open = true;
  }
  CSS.highlights.set("fv-find-current", new Highlight(range));
  scrollTo(root, boxOf(range), center);
}

/** A match in a table row that is not drawn: has the table draw it, then finds
 *  the same match among the row's own text. */
async function revealRow(m: Match, at: PageText): Promise<StaticRange | null> {
  const table: RowTable | undefined = tableAt(at, m.start);
  if (!table?.detail.reveal) return null;
  const cell = lastAtOrBefore(table.cellStarts, m.start);
  const row = table.cellRows[cell]!;
  // Which match of its row this is.
  const rowStart = table.cellStarts[table.cellRows.indexOf(row)]!;
  const nth = matches.filter((x) => x.start >= rowStart && x.start < m.start).length;
  const el = await table.detail.reveal(row);
  if (!el) return null;
  const { query, options } = useFind.getState();
  const inRow = collectText(el);
  const answer = await match({ id: ++jobId, text: inRow.text, query, options, max: 1000 });
  if (!answer.ok || !answer.spans.length) return null;
  const k = Math.min(nth, answer.spans.length / 2 - 1);
  return rangeOf(inRow, answer.spans[2 * k]!, answer.spans[2 * k + 1]!);
}

/** Scrolls each box from the match outwards so the match is in view. */
function scrollTo(root: HTMLElement, rect: DOMRect, center: boolean): void {
  root.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
  const margin = 40;
  const view = root.getBoundingClientRect();
  if (center || rect.top < view.top + margin || rect.bottom > view.bottom - margin) {
    root.scrollTop += rect.top - view.top - (center ? view.height / 2 : view.height / 3);
  }
  // A wide code block or table scrolls sideways on its own.
  let el = document.elementFromPoint(Math.max(view.left, Math.min(rect.left, view.right - 1)), Math.max(view.top, Math.min(rect.top + rect.height / 2, view.bottom - 1)));
  for (; el && el !== root; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth) continue;
    const box = el.getBoundingClientRect();
    if (rect.left < box.left || rect.right > box.right) el.scrollLeft += rect.left - box.left - box.width / 3;
  }
}

// ---- what the bar, keys and commands call ---------------------------------

let typingTimer = 0;
let refreshTimer = 0;

/** Opens the bar. A selection in the page becomes the text to find. */
export function openFind(): void {
  const selected = window.getSelection()?.toString() ?? "";
  const root = viewerRoot();
  const fromPage = selected && !selected.includes("\n") && root?.contains(window.getSelection()!.anchorNode);
  useFind.setState({ open: true, wantFocus: true, ...(fromPage && { query: selected }) });
  watch();
  void search("typing");
}

export function setQuery(query: string, options?: MatchOptions): void {
  useFind.setState((s) => ({ query, options: options ?? s.options }));
  window.clearTimeout(typingTimer);
  typingTimer = window.setTimeout(() => void search("typing"), TYPING_MS);
}

export function toggleOption(key: keyof MatchOptions): void {
  const { options, query } = useFind.getState();
  setQuery(query, { ...options, [key]: !options[key] });
}

/** Next (1) or previous (-1). Opens the bar with the last text when closed. */
export async function step(by: 1 | -1): Promise<void> {
  const state = useFind.getState();
  if (!state.open) {
    openFind();
    return;
  }
  if (!state.count) return;
  const current = (state.current + by + state.count) % state.count;
  useFind.setState({ current });
  await show(current, false);
}

/** Closes the bar and leaves the match it was at selected, as a browser does. */
export function closeFind(): void {
  const m = matches[useFind.getState().current];
  useFind.setState({ open: false, count: 0, current: -1, error: null, marks: [] });
  clearPaint();
  unwatch();
  const selected = m?.range && m.range.startContainer.isConnected ? liveRange(m.range) : null;
  if (selected) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(selected);
  }
  matches = [];
  page = null;
  rowRange = null;
  opened = new WeakSet();
}

/**
 * For the command line and the search panel: find this on the shown file.
 * `near` picks the match: the first one at or after an element, or the n-th
 * match (0 is the first).
 */
export async function findOnPage(query: string, options: MatchOptions, near?: Element | number): Promise<{ count: number; current: number; error: string | null }> {
  useFind.setState({ open: true, query, options });
  watch();
  // A long file still being read: count and pick the match in the whole of it.
  const root = viewerRoot();
  if (root) await whenRead(root);
  window.clearTimeout(typingTimer);
  await search("typing");
  if (typeof near === "number") {
    if (near < matches.length) {
      useFind.setState({ current: near });
      await show(near, true);
    }
  } else if (near) {
    const at = matches.findIndex((m) => m.range && near.compareDocumentPosition(m.range.startContainer) & (Node.DOCUMENT_POSITION_FOLLOWING | Node.DOCUMENT_POSITION_CONTAINED_BY));
    if (at >= 0) {
      useFind.setState({ current: at });
      await show(at, true);
    }
  }
  const { count, current, error } = useFind.getState();
  return { count, current: current + 1, error };
}

// The page can change while the bar is open: a live reload, another file,
// rows drawn while scrolling. Search again, staying near the same match.
let observer: MutationObserver | null = null;
let resize: ResizeObserver | null = null;

function watch(): void {
  if (observer) return;
  observer = new MutationObserver((records) => {
    const root = viewerRoot();
    if (!root || !records.some((r) => root.contains(r.target))) return;
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(() => void search("refresh"), REFRESH_MS);
  });
  // The attribute moves when the other pane becomes the active one.
  observer.observe(document.body, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: [ACTIVE_BOX, READ_ATTR, STALE_ATTR] });
  resize = new ResizeObserver(scheduleMarks);
  shownRoot = viewerRoot();
  if (shownRoot) resize.observe(shownRoot);
}

function unwatch(): void {
  observer?.disconnect();
  resize?.disconnect();
  observer = null;
  resize = null;
  shownRoot = null;
  window.clearTimeout(refreshTimer);
}

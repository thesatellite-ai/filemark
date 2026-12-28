import { drawTo, topBlocks } from "@filemark/core";
import { attempt, bridge } from "../bridge";
import "./reading.css";
import { keepPlace } from "./place";
import { forgetHeadings, headingKey, headingLevel, pageOf, readingHeading, shownPage, shownPages, type ShownPage } from "./page";

/**
 * Folding: the arrow beside a heading hides its section, up to the next
 * heading of the same or a higher level. Folds are kept for each file in the
 * project's storage. Folded text stays in the page, only hidden, so find in
 * page still sees it and opens the fold with `revealFolded`.
 */

/** On a heading that has a section: "open" or "closed". */
const FOLD = "data-fm-fold";
/** On each top-level block a closed fold hides. */
const HIDDEN = "data-fm-fold-hidden";
/** The arrow sits this far left of the heading's text, in px; see reading.css. */
const ARROW_PX = 22;

const storageKey = (fileId: string): string => `folds:${fileId}`;

/** Folded headings per file. Missing until read from storage. */
const folded = new Map<string, Set<string>>();
const reading = new Map<string, Promise<void>>();

function load(fileId: string): Promise<void> {
  let pending = reading.get(fileId);
  if (!pending) {
    pending = attempt(bridge.storageGet("project", storageKey(fileId))).then((keys) => {
      folded.set(fileId, new Set(Array.isArray(keys) ? (keys as string[]) : []));
      applyFoldsOf(fileId);
    });
    reading.set(fileId, pending);
  }
  return pending;
}

function save(fileId: string): void {
  const keys = [...(folded.get(fileId) ?? [])];
  void attempt(keys.length ? bridge.storageSet("project", storageKey(fileId), keys) : bridge.storageDelete("project", storageKey(fileId)));
}

const setFlag = (el: Element, name: string, value: string | null): void => {
  if (el.getAttribute(name) === value) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
};

/** Marks headings and hides the blocks of closed sections. Cheap when nothing
 *  changed, so it runs after every change to the page. */
export function applyFolds(page: ShownPage): void {
  if (!page.body) return;
  forgetHeadings(page.body);
  const keys = folded.get(page.fileId);
  if (!keys) return void load(page.fileId);
  const blocks = topBlocks(page.body);
  // Hiding goes on until a heading of this level or higher.
  let hideUntil = 0;
  blocks.forEach((el, i) => {
    const level = headingLevel(el);
    if (level && level <= hideUntil) hideUntil = 0;
    setFlag(el, HIDDEN, hideUntil ? "" : null);
    if (!level) return;
    const next = blocks[i + 1];
    const hasSection = next !== undefined && !(headingLevel(next) && headingLevel(next) <= level);
    const closed = hasSection && keys.has(headingKey(el));
    setFlag(el, FOLD, hasSection ? (closed ? "closed" : "open") : null);
    if (closed && !hideUntil) hideUntil = level;
  });
}

/** Folds belong to the file, so every pane that shows it follows. */
function applyFoldsOf(fileId: string): ShownPage[] {
  const pages = shownPages().filter((page) => page.fileId === fileId);
  for (const page of pages) applyFolds(page);
  return pages;
}

function setFolded(page: ShownPage, headings: Element[], closed: boolean): boolean {
  return setFoldedKeys(page, headings.map(headingKey), closed);
}

function setFoldedKeys(page: ShownPage, names: string[], closed: boolean): boolean {
  const keys = folded.get(page.fileId);
  if (!keys) return false;
  const before = keys.size;
  for (const key of names) {
    if (closed) keys.add(key);
    else keys.delete(key);
  }
  if (keys.size === before) return false;
  // A fold above the top of the box must not move the text being read, in
  // any pane that shows the file.
  keepPlace(applyFoldsOf(page.fileId));
  save(page.fileId);
  return true;
}

/** Headings that start a section, in their order. */
export function foldableHeadings(page = shownPage()): HTMLElement[] {
  return page?.body ? (topBlocks(page.body).filter((el) => el.hasAttribute(FOLD)) as HTMLElement[]) : [];
}

export const isFolded = (heading: Element): boolean => heading.getAttribute(FOLD) === "closed";

/** Folds or opens these sections, in the pane that holds them. */
export function foldSections(headings: Element[], closed: boolean): void {
  const page = headings[0] ? pageOf(headings[0]) : null;
  if (page) setFolded(page, headings, closed);
}

/** Folds or opens sections by their names (headingKey), drawn or not: a long
 *  document drawn by section has only some of its headings in the page. */
export function foldKeys(page: ShownPage, keys: string[], closed: boolean): void {
  setFoldedKeys(page, keys, closed);
}

/** Whether the section with this name (headingKey) is folded in the file. */
export const isKeyFolded = (fileId: string, key: string): boolean => folded.get(fileId)?.has(key) ?? false;

/** The section being read, folded or opened; its heading stays in sight. */
export function foldReadingSection(closed: boolean): void {
  const page = shownPage();
  const heading = page && readingHeading(page);
  if (!page || !heading || !heading.hasAttribute(FOLD)) return;
  setFolded(page, [heading], closed);
  if (heading.getBoundingClientRect().top < page.scroller.getBoundingClientRect().top) heading.scrollIntoView({ block: "start" });
}

/** Resolves once the shown file's folds are read from storage. */
export const foldsRead = (fileId: string): Promise<void> => load(fileId);

export const canFold = (): boolean => foldableHeadings().length > 0;
export const hasFolds = (): boolean => foldableHeadings().some(isFolded);

/**
 * Opens every fold that hides this node, at once, so the caller can scroll to
 * it right after. True when something was opened.
 */
export function revealFolded(node: Node): boolean {
  const page = pageOf(node);
  let block: Element | null = node instanceof Element ? node : node.parentElement;
  while (block && block.parentElement !== page?.body) block = block.parentElement;
  if (!page || !block?.hasAttribute(HIDDEN)) return false;
  // Every closed heading above it whose section reaches it.
  const opening: Element[] = [];
  let level = headingLevel(block) || Infinity;
  for (let el = block.previousElementSibling; el && level > 1; el = el.previousElementSibling) {
    const own = headingLevel(el);
    if (!own || own >= level) continue;
    level = own;
    if (isFolded(el)) opening.push(el);
  }
  return opening.length > 0 && setFolded(page, opening, false);
}

/** A click on the arrow, left of a heading's text. */
function onClick(e: MouseEvent): void {
  const heading = (e.target as Element | null)?.closest?.(`[${FOLD}]`);
  if (!heading || e.button !== 0) return;
  const left = heading.getBoundingClientRect().left;
  if (e.clientX >= left || e.clientX < left - ARROW_PX) return;
  e.preventDefault();
  foldSections([heading], !isFolded(heading));
}

/** A contents link to a heading in a folded section opens the fold first. */
function onContentsClick(e: MouseEvent): void {
  const link = (e.target as Element | null)?.closest?.<HTMLAnchorElement>(".fv-toc a[href^='#']");
  const id = link && decodeURIComponent(link.hash.slice(1));
  // A long document drawn by section: the heading's part first.
  if (id) drawTo(link.closest("[data-fv-viewer-scroll], [data-fv-pane-scroll]") ?? document, { id });
  const target = id && document.getElementById(id);
  if (target) revealFolded(target);
}

export function listenForFolds(): void {
  document.addEventListener("click", onClick, true);
  document.addEventListener("click", onContentsClick, true);
}

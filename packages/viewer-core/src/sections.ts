/**
 * A very long Markdown document is drawn by section (mdx-viewer's
 * SectionedBody): the sections near the screen are in the page, the others
 * are boxes of about their height until the reader comes near them.
 *
 * Anything that looks for a place in the document (a heading, a line, a saved
 * scroll position) first calls drawTo, which draws the section that holds it
 * right away, so the lookup finds it in the page as it would in a short one.
 * Print, copy and image export draw the whole document the same way.
 *
 * The sections are in a box with SECTIONS_ATTR, and a drawn section is a box
 * with SECTION_ATTR; both are `display: contents`, so the blocks lay out as
 * top-level blocks of the body. topBlocks gives them in order, as
 * `body.children` gives them in a document drawn whole.
 */

export const SECTIONS_ATTR = "data-fv-sections";
export const SECTION_ATTR = "data-fv-section";
/** On a section not drawn yet: an empty box of about its height. */
export const UNDRAWN_ATTR = "data-fv-undrawn";
export const DRAW_TO_EVENT = "fv-draw-to";
/** Asks a sectioned body for every id its file has, drawn or not (see sectionIds). */
export const IDS_EVENT = "fv-section-ids";
/** Asks a sectioned body for the headings of its top-level blocks, drawn or
 *  not (see sectionHeadings). */
export const HEADINGS_EVENT = "fv-section-headings";
/** Sent on window by a host when tabs close, with the ids of the files still
 *  open in a tab (detail: string[]): a viewer drops what it keeps for the
 *  others (a sectioned body's finished reads). See openFilesChanged. */
export const OPEN_FILES_EVENT = "fv-open-files";

/** Tells the viewers which files are still open in a tab (by file id). */
export function openFilesChanged(ids: readonly string[]): void {
  window.dispatchEvent(new CustomEvent<string[]>(OPEN_FILES_EVENT, { detail: [...ids] }));
}

/** On a sectioned body once the background read of the whole file is done.
 *  Before that only the first part is in the page, and a draw of the whole
 *  document waits for it (export, print and copy must see every part). */
export const READ_ATTR = "data-fv-read";
/** On a sectioned body that still shows the last version of the file while
 *  the new one is read. Its task boxes do nothing then: their lines are the
 *  old version's, and a tick would land on the wrong line of the new one. */
export const STALE_ATTR = "data-fv-stale";

/** On a small piece of the document shown at the reader's place while the
 *  file is still read (mdx-viewer's UnreadRest). It is a picture of the text,
 *  not the text: what looks for words or headings in the page skips it. */
export const PIECE_ATTR = "data-fv-piece";
/** On the sign that a long file is still being read: not a block of it. */
export const READING_SIGN_ATTR = "data-fv-reading-sign";

/**
 * Waits until every sectioned body in `root` has read its whole file (true),
 * or answers false at once when none is still reading. A lookup that found
 * nothing in the first part waits for this and looks again: what it wants may
 * be further on. Gives up (false) after `maxMs`; the read of 10 MB takes
 * about 30 s on a slow machine, hence the default.
 */
export function whenRead(root: ParentNode, maxMs = 120_000): Promise<boolean> {
  const reading = (): boolean => bodiesIn(root).some((b) => !b.hasAttribute(READ_ATTR));
  if (!reading()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(ok);
    };
    // childList too: the body may go away (another file, the tab closed).
    const observer = new MutationObserver(() => !reading() && done(true));
    const timer = setTimeout(() => done(false), maxMs);
    observer.observe(root as Node, { subtree: true, childList: true, attributes: true, attributeFilter: [READ_ATTR] });
  });
}

/** What sectionIds answers: `known` is false while a body still reads its file. */
export interface SectionIds {
  ids: Set<string>;
  known: boolean;
}

/**
 * Every id (heading, footnote, id set in HTML) of the sectioned documents in
 * `root`, drawn or not, without drawing anything. For checks that run over
 * every link of a page, such as marking broken `#links`: a drawTo per link
 * would draw the whole document, and costs a search of the page each time.
 * See BIG_FILES.md, "Links, footnotes and ids".
 */
export function sectionIds(root: ParentNode | null | undefined): SectionIds {
  const out: SectionIds = { ids: new Set(), known: true };
  if (root) for (const body of bodiesIn(root)) body.dispatchEvent(new CustomEvent<SectionIds>(IDS_EVENT, { detail: out }));
  return out;
}

/** A heading that is a top-level block of a sectioned document. */
export interface BlockHeading {
  /** Its link name (id), else its text: as the page names a drawn one. */
  key: string;
  text: string;
  level: number;
  /** Followed by a block that is not a heading of its level or higher: it
   *  has a section to fold. */
  hasSection: boolean;
}

/** What sectionHeadings answers: `known` is false while a body still reads
 *  its file. */
export interface SectionHeadings {
  headings: BlockHeading[];
  known: boolean;
}

/**
 * The headings of the top-level blocks of the sectioned documents in `root`,
 * drawn or not, in order; null when `root` has no sectioned document. For
 * what works on every section of a document (folding), where the page has
 * only the parts drawn so far.
 */
export function sectionHeadings(root: ParentNode | null | undefined): SectionHeadings | null {
  const bodies = root ? bodiesIn(root) : [];
  if (!bodies.length) return null;
  const out: SectionHeadings = { headings: [], known: true };
  for (const body of bodies) body.dispatchEvent(new CustomEvent<SectionHeadings>(HEADINGS_EVENT, { detail: out }));
  return out;
}

/** Whether this element is in a version of the document that is being
 *  replaced (see STALE_ATTR). */
export function inStaleVersion(el: Element): boolean {
  return el.closest(`[${STALE_ATTR}]`) !== null;
}

/** Whether some sectioned body in `root` still reads its file (only its
 *  first part is in the page), or reads a newer version of it (the version
 *  shown is the one before). The window says so (`loading`). */
export function stillReading(root: ParentNode | null | undefined): boolean {
  return !!root && bodiesIn(root).some((b) => !b.hasAttribute(READ_ATTR) || b.hasAttribute(STALE_ATTR));
}

/** Whether some sectioned body in `root` still reads its file or still has
 *  parts not drawn: a draw of the whole document is not finished yet. */
export function stillDrawing(root: ParentNode): boolean {
  return bodiesIn(root).some((b) => !b.hasAttribute(READ_ATTR) || b.querySelector(`[${UNDRAWN_ATTR}]`) !== null);
}

export type DrawTarget =
  /** The element with this id (a heading's link name, a footnote). */
  | { id: string }
  /** The block that holds this line, counted as the page's `data-line`
   *  marks count it (from the end of the frontmatter). */
  | { line: number }
  /** The part that holds this node (text found in a part not drawn yet). */
  | { node: Node }
  /** What is on screen when the scroll box is at this scroll position. */
  | { top: number }
  /** The whole document. */
  | { all: true };

/** Sectioned bodies in `root`, `root` itself included. */
function bodiesIn(root: ParentNode): Element[] {
  const own = root instanceof Element && root.matches(`[${SECTIONS_ATTR}]`) ? [root] : [];
  return [...own, ...root.querySelectorAll(`[${SECTIONS_ATTR}]`)];
}

/** What a sectioned body gets with DRAW_TO_EVENT. It sets `ready` to false
 *  when it cannot have the target in the page yet: the target is past the
 *  part drawn before the background read is done. */
export interface DrawRequest {
  target: DrawTarget;
  ready: boolean;
}

/**
 * Draws, before it returns, the part of every sectioned document in `root`
 * (a scroll box, a viewer, or the whole page) that holds `target`. Does
 * nothing for documents that are drawn whole.
 *
 * Answers false when a document is still being read and the target is past
 * its first part. The body then goes there by itself once the read is done,
 * unless the reader or another jump moves the page first. A caller must not
 * take the nearest block it can find instead: that block is the end of the
 * first part, and a jump there counts as a move that cancels the real one.
 * Wait with whenRead and look again (BIG_FILES.md, "Keeping the place").
 */
export function drawTo(root: ParentNode | null | undefined, target: DrawTarget): boolean {
  if (!root) return true;
  let ready = true;
  for (const body of bodiesIn(root)) {
    const detail: DrawRequest = { target, ready: true };
    body.dispatchEvent(new CustomEvent<DrawRequest>(DRAW_TO_EVENT, { detail }));
    if (!detail.ready) ready = false;
  }
  return ready;
}

/** The top-level blocks of a document body, in order: a drawn section's
 *  blocks in its place, a section not drawn yet as its one box. */
export function topBlocks(body: Element): Element[] {
  const out: Element[] = [];
  for (const el of body.children) {
    if (el.hasAttribute(READING_SIGN_ATTR)) continue;
    if (el.hasAttribute(SECTIONS_ATTR) || (el.hasAttribute(SECTION_ATTR) && !el.hasAttribute(UNDRAWN_ATTR))) out.push(...topBlocks(el));
    else out.push(el);
  }
  return out;
}

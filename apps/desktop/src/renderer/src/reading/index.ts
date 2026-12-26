import { markReadingHeading } from "./contents";
import { applyFolds, listenForFolds } from "./folds";
import { keepPlace, keepReadingPlace, noteSoon } from "./place";
import { boxesTouched, pageOf, type ShownPage } from "./page";

export { revealFolded } from "./folds";
export { useReadingHeading, type HeadingInfo, type ReadingHeading } from "./contents";

/**
 * Starts the reading place of the window: folds, the line kept in place, the
 * marks of changes and of the section being read. All of it works on the
 * drawn page, after each change to it and before it is painted.
 */
export function startReading(): void {
  listenForFolds();
  keepReadingPlace();
  // The reading mark needs no hurry: once a frame is enough, for the boxes
  // that scrolled or changed.
  const pagesOf = (boxes: Iterable<Element>): ShownPage[] => [...boxes].map(pageOf).filter((page): page is ShownPage => page !== null);
  let frame = 0;
  let waiting = new Set<HTMLElement>();
  const markLater = (box: HTMLElement): void => {
    waiting.add(box);
    if (frame) return;
    frame = requestAnimationFrame(() => {
      const pages = pagesOf(waiting);
      frame = 0;
      waiting = new Set();
      markReadingHeading(pages);
    });
  };
  // Text that wraps anew (a panel opening, the divider between the sides, the
  // text size or width) changes the size of the drawn document: keep its
  // place. Seen after layout, before paint.
  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) if (!target.isConnected) sizes.unobserve(target);
    const pages = pagesOf(entries.map((e) => e.target).filter((root) => root.isConnected));
    keepPlace(pages);
    for (const page of pages) markLater(page.scroller);
  });
  // Mutation callbacks run before the browser paints, so a fold or a kept
  // place never shows a wrong first frame. Only the pages that changed are
  // worked on: a change outside every document costs nothing.
  new MutationObserver((records) => {
    const changed = pagesOf(boxesTouched(records));
    for (const page of changed) {
      sizes.observe(page.root);
      applyFolds(page);
      markLater(page.scroller);
    }
    keepPlace(changed);
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["id"] });
  // One listener for every box: a scroll names the box that moved.
  document.addEventListener(
    "scroll",
    (e) => {
      const box = e.target;
      if (!(box instanceof HTMLElement) || pageOf(box)?.scroller !== box) return;
      noteSoon(box);
      markLater(box);
    },
    { capture: true, passive: true },
  );
}

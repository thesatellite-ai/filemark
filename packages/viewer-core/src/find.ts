/**
 * How a host's find in page reaches text that a viewer does not keep in the
 * page. Plain DOM events, so a viewer needs nothing from the host.
 *
 * - A viewer that draws only some of its rows (a long table) marks its
 *   element with FIND_ROWS_ATTR and answers FIND_ROWS_EVENT by filling the
 *   event's detail: the text of every row, cell by cell, and a way to bring a
 *   row into the page.
 * - A viewer with folded parts that are not in the page (a JSON tree) marks
 *   its element with FIND_OPEN_ATTR and opens them on FIND_OPEN_EVENT.
 */
export const FIND_ROWS_ATTR = "data-fv-find-rows";
export const FIND_ROWS_EVENT = "fv-find-rows";
export const FIND_OPEN_ATTR = "data-fv-find-open";
export const FIND_OPEN_EVENT = "fv-find-open";

export interface FindRowsDetail {
  /** Every row in the order shown, each as its cells' text. */
  rows?: string[][];
  /** Scrolls the row into view and gives back its element once it is drawn. */
  reveal?(row: number): Promise<Element | null>;
}

/** Sent to the viewer's scroll box when something else scrolls it on purpose
 *  (find in page), so it stops putting back the place it restored. */
export const SCROLL_CLAIM_EVENT = "fv-scroll-claim";

/** The event's detail, where it says more. */
export interface ScrollClaim {
  /** Not a jump: the viewer puts back the reader's own place and holds it. */
  keepsPlace?: boolean;
}

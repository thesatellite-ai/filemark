/**
 * Saving the drawings and pictures of a document as image files.
 *
 * A viewer marks each drawing with `visualProps()`. The rest of this folder
 * finds the marks, draws each one again as a standalone SVG (draw.ts), turns
 * it into a PNG when asked (raster.ts), and hands the files to the host's
 * `ImageSaver` (saver.ts).
 */

/** Marks the element that holds one drawing: "diagram" or "chart". */
export const VISUAL_ATTR = "data-fv-visual";
/** "loading", "ready" or "error". */
export const VISUAL_STATE_ATTR = "data-fv-visual-state";
/** Its own title, when the author gave it one. */
export const VISUAL_TITLE_ATTR = "data-fv-visual-title";
/** What it is in a file name, when it has no title: "flowchart", "bar-chart". */
export const VISUAL_NAME_ATTR = "data-fv-visual-name";
/**
 * On the `<svg>` that is the whole drawing, or on its parent. Without it the
 * marked element is drawn as it stands, text around the SVG included.
 * "fit": the reader can move the drawing inside the SVG, so its content is
 * measured; any other value: the SVG's viewBox is the drawing.
 */
export const VISUAL_SVG_ATTR = "data-fv-visual-svg";
/** Not part of the drawing: toolbars, tables for screen readers. */
export const EXPORT_SKIP_ATTR = "data-fv-export-skip";
/** On a document while its images are being saved. A host that hides parts of
 *  it with CSS (folded sections) shows them while this is there. */
export const DRAW_ALL_ATTR = "data-fv-draw-all";
/** A picture whose address is still being looked up. */
export const PICTURE_STATE_ATTR = "data-fv-picture";
/** The address of a picture as the document writes it. */
export const PICTURE_SRC_ATTR = "data-fv-picture-src";

export type VisualKind = "diagram" | "chart";
export type VisualState = "loading" | "ready" | "error";
export type ImageKind = VisualKind | "picture";
export type DrawingFormat = "png" | "svg";

export interface VisualInfo {
  kind: VisualKind;
  state: VisualState;
  title?: string;
  name?: string;
}

/** The marks of a drawing, spread onto its outer element. */
export function visualProps({ kind, state, title, name }: VisualInfo): Record<string, string | undefined> {
  return {
    [VISUAL_ATTR]: kind,
    [VISUAL_STATE_ATTR]: state,
    [VISUAL_TITLE_ATTR]: title || undefined,
    [VISUAL_NAME_ATTR]: name || undefined,
  };
}

/** One image, ready to be saved. */
export interface ImageFile {
  name: string;
  kind: ImageKind;
  blob: Blob;
}

/** Something that was in the document but not saved, and why. */
export interface SkippedImage {
  name: string;
  kind: ImageKind;
  reason: string;
}

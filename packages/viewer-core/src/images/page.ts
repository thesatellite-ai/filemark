import { FIND_OPEN_EVENT } from "../find";
import { LAZY_ATTR } from "../lazyBlocks";
import { drawTo, stillDrawing } from "../sections";
import { drawVisual, type Drawing } from "./draw";
import { drawAllParts } from "./exporting";
import { fileSlug, nameFromAddress, UniqueNames } from "./names";
import { toPng } from "./raster";
import {
  DRAW_ALL_ATTR,
  EXPORT_SKIP_ATTR,
  PICTURE_SRC_ATTR,
  PICTURE_STATE_ATTR,
  VISUAL_ATTR,
  VISUAL_NAME_ATTR,
  VISUAL_STATE_ATTR,
  VISUAL_TITLE_ATTR,
  type DrawingFormat,
  type ImageFile,
  type ImageKind,
  type SkippedImage,
} from "./types";

/** How often to look whether everything is drawn, and how many looks in a row
 *  must find nothing new: a tab that opens starts drawing a moment later. */
const POLL_MS = 100;
const QUIET_POLLS = 3;
/** With nothing getting ready for this long, the rest counts as stuck. */
const STUCK_MS = 20_000;
/** Bars that grow and mind maps that unfold are given this long to finish. */
const MOVING_MS = 5_000;
/** A very long file is read in the background (10 MB: about 30 s on a slow
 *  machine); export waits this long at most for the read to finish. */
const READ_MS = 120_000;
/** Smaller pictures that the document does not name (no PICTURE_SRC_ATTR) are
 *  icons in the text; they are listed as skipped. A picture the document names
 *  is saved at any size, and emoji are never saved. */
const MIN_PICTURE = 32;
/** Smaller SVGs written in the document are icons. */
const MIN_SVG = { width: 80, height: 48 };

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const STILL_LOADING = "It was still loading.";
const NOT_LOADED = "The picture did not load.";
const NOT_DRAWN = "It could not be drawn: the document shows an error in its place.";

export interface ExportOptions {
  /** For diagrams and charts. Pictures keep their own format. */
  format?: DrawingFormat;
  /** Leaves out the other kinds. */
  only?: readonly ImageKind[];
  /** Reads a picture the page itself may not read. */
  readPicture?: (src: string) => Promise<Blob>;
  onProgress?: (done: number, total: number) => void;
}

export interface ExportedImages {
  files: ImageFile[];
  skipped: SkippedImage[];
}

interface Found {
  el: Element;
  kind: ImageKind;
  /** File name without its ending; may be empty. */
  name: string;
  state: "loading" | "ready" | "error" | "small";
}

const attr = (el: Element, name: string): string => el.getAttribute(name) ?? "";
const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
const isPicture = (el: Element): el is HTMLImageElement => el instanceof HTMLImageElement;

/** The words of a heading, without the buttons a host puts into it. */
function headingText(heading: Element): string {
  const copy = heading.cloneNode(true) as Element;
  copy.querySelectorAll("button,svg,[aria-hidden=true]").forEach((el) => el.remove());
  return copy.textContent ?? "";
}

function nameOf(el: Element, heading: string): string {
  if (isPicture(el)) {
    // The address in the document, not the blob: link it became.
    return nameFromAddress(attr(el, PICTURE_SRC_ATTR) || attr(el, "src")) || fileSlug(el.alt) || fileSlug(`${heading} picture`);
  }
  const visual = el.closest(`[${VISUAL_ATTR}]`) ?? el;
  const title = fileSlug(attr(visual, VISUAL_TITLE_ATTR) || attr(el, "aria-label"));
  return title || fileSlug(`${heading} ${attr(visual, VISUAL_NAME_ATTR) || "drawing"}`);
}

const pictureLoading = (img: HTMLImageElement): boolean => attr(img, PICTURE_STATE_ATTR) === "loading" || !img.complete;

/** Everything in the document that can be an image file, from top to bottom. */
function find(root: HTMLElement): Found[] {
  const found: Found[] = [];
  let heading = "";
  for (const el of root.querySelectorAll(`[${VISUAL_ATTR}],img,svg,${HEADINGS}`)) {
    if (el.closest(`[${EXPORT_SKIP_ATTR}]`)) continue;
    const around = el.parentElement?.closest(`[${VISUAL_ATTR}]`);
    if (around && root.contains(around)) continue;
    if (el.matches(HEADINGS)) {
      heading = headingText(el);
      continue;
    }
    const mark = attr(el, VISUAL_ATTR);
    if (mark) {
      const state = attr(el, VISUAL_STATE_ATTR);
      found.push({ el, kind: mark === "chart" ? "chart" : "diagram", name: nameOf(el, heading), state: state === "loading" || state === "error" ? state : "ready" });
    } else if (isPicture(el)) {
      if (el.classList.contains("emoji")) continue;
      const loading = pictureLoading(el);
      let small = false;
      if (!loading && el.naturalWidth && !attr(el, PICTURE_SRC_ATTR)) {
        const box = el.getBoundingClientRect();
        small = Math.max(el.naturalWidth, box.width) <= MIN_PICTURE && Math.max(el.naturalHeight, box.height) <= MIN_PICTURE;
      }
      found.push({ el, kind: "picture", name: nameOf(el, heading), state: loading ? "loading" : small ? "small" : "ready" });
    } else if (el instanceof SVGSVGElement && !el.parentElement?.closest("svg,button,.katex")) {
      const box = el.getBoundingClientRect();
      if (box.width >= MIN_SVG.width && box.height >= MIN_SVG.height) found.push({ el, kind: "diagram", name: nameOf(el, heading), state: "ready" });
    }
  }
  return found;
}

/** Brings every part of the document into the page and waits until it is
 *  drawn. Returns what puts the document back as the reader had it. */
async function drawEverything(root: HTMLElement): Promise<() => void> {
  const undo: (() => void)[] = [];
  const bodies = [...(root.matches(`[${LAZY_ATTR}]`) ? [root] : []), ...root.querySelectorAll(`[${LAZY_ATTR}]`)];
  for (const body of bodies) body.dispatchEvent(new CustomEvent(FIND_OPEN_EVENT));
  // A document drawn by section: every section (they stay drawn after).
  drawTo(root, { all: true });
  root.setAttribute(DRAW_ALL_ATTR, "");
  undo.push(() => root.removeAttribute(DRAW_ALL_ATTR));
  undo.push(drawAllParts());

  const opened: HTMLDetailsElement[] = [];
  const openAll = (): void => {
    for (const el of root.querySelectorAll("details:not([open])")) {
      // The source under a broken diagram and the like holds no image.
      if (el.closest(`[${VISUAL_ATTR}]`)) continue;
      (el as HTMLDetailsElement).open = true;
      opened.push(el as HTMLDetailsElement);
    }
    for (const img of root.querySelectorAll("img")) if (img.loading === "lazy") img.loading = "eager";
  };
  undo.push(() => opened.forEach((el) => (el.open = false)));

  let quiet = 0;
  let before = "";
  let moved = performance.now();
  let drawing = false;
  const watcher = new MutationObserver((changes) => {
    drawing ||= changes.some(({ target }) => (target instanceof Element ? target : target.parentElement)?.closest(`[${VISUAL_ATTR}]`));
  });
  watcher.observe(root, { subtree: true, childList: true, attributes: true });
  while (quiet < QUIET_POLLS) {
    openAll();
    await pause(POLL_MS);
    const all = find(root);
    const loading = all.filter((f) => f.state === "loading").length;
    const now = `${all.length} ${loading}`;
    if (now !== before) moved = performance.now();
    // A sectioned document still reading its file has only its first part in
    // the page; drawTo({all}) above draws the rest once the read is done.
    const reading = stillDrawing(root);
    quiet = now === before && loading === 0 && !drawing && !reading ? quiet + 1 : 0;
    before = now;
    drawing = false;
    if (performance.now() - moved > (reading ? READ_MS : loading ? STUCK_MS : MOVING_MS)) break;
  }
  watcher.disconnect();
  return () => undo.reverse().forEach((step) => step());
}

/** The boxes that scroll around the document: opening parts of it moves them. */
function keepScroll(root: HTMLElement): () => void {
  const at: [Element, number, number][] = [];
  for (let el: Element | null = root; el; el = el.parentElement) {
    if (el.scrollTop || el.scrollLeft) at.push([el, el.scrollTop, el.scrollLeft]);
  }
  return () => {
    for (const [el, top, left] of at) {
      el.scrollTop = top;
      el.scrollLeft = left;
    }
  };
}

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
  "image/tiff": "tif",
  "image/apng": "png",
};
const KNOWN_EXTENSIONS = new Set([...Object.values(EXTENSIONS), "jpeg", "tiff", "apng", "jfif"]);

/** The ending a picture had, else the one of its type; null when it is no picture. */
export function pictureExtension(src: string, type: string): string | null {
  const plain = type.split(";")[0]!.trim().toLowerCase();
  const own = /\.([a-z0-9]+)$/i.exec(/^(data|blob):/i.test(src) ? "" : src.split(/[?#]/)[0]!)?.[1]?.toLowerCase();
  const known = own && KNOWN_EXTENSIONS.has(own) ? own : null;
  if (EXTENSIONS[plain]) {
    // "photo.jpeg" stays .jpeg; "photo.png" that is a JPEG gets the right ending.
    const same = known && (known === EXTENSIONS[plain] || (plain === "image/jpeg" && /^(jpeg|jfif)$/.test(known)) || (plain === "image/tiff" && known === "tiff") || (known === "apng" && EXTENSIONS[plain] === "png"));
    return same ? known : EXTENSIONS[plain];
  }
  // Files from disk may come without a type.
  return !plain || plain === "application/octet-stream" ? known : null;
}

async function fetchPicture(src: string): Promise<Blob> {
  const response = await fetch(src);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

/** The bytes of a picture as they are. */
export async function readPicture(img: HTMLImageElement, read?: ExportOptions["readPicture"]): Promise<{ blob: Blob; ext: string }> {
  const src = img.currentSrc || img.src;
  const blank = img.complete && !img.naturalWidth;
  // An SVG without a size of its own also counts as blank, and is fine.
  if (!src || (blank && !/svg/i.test(src))) throw new Error(NOT_LOADED);
  let blob: Blob;
  try {
    blob = await fetchPicture(src);
  } catch {
    try {
      if (!read) throw new Error("no other way");
      blob = await read(src);
    } catch {
      throw new Error(blank ? NOT_LOADED : "The site it comes from does not let it be copied. Open the picture itself to save it.");
    }
  }
  const ext = pictureExtension(attr(img, PICTURE_SRC_ATTR) || src, blob.type);
  if (!ext) throw new Error("Its address did not give a picture.");
  return { blob, ext };
}

export const svgBlob = ({ svg }: Drawing): Blob => new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${svg}`], { type: "image/svg+xml" });

/** One drawing as a file, with a name of its own. */
export async function drawingFile(el: Element, format: DrawingFormat): Promise<ImageFile> {
  let root: HTMLElement | null = null;
  for (let at = el.closest<HTMLElement>("article"); at; at = at.parentElement?.closest<HTMLElement>("article") ?? null) root = at;
  const visual = el.closest(`[${VISUAL_ATTR}]`) ?? el;
  const name = (root && find(root).find((f) => f.el === visual)?.name) || nameOf(visual, "") || "image";
  const drawing = await drawVisual(visual);
  return {
    name: `${name}.${format}`,
    kind: attr(visual, VISUAL_ATTR) === "chart" ? "chart" : "diagram",
    blob: format === "svg" ? svgBlob(drawing) : await toPng(drawing),
  };
}

/** One picture as a file, in the format it has. */
export async function pictureFile(img: HTMLImageElement, read?: ExportOptions["readPicture"]): Promise<ImageFile> {
  const { blob, ext } = await readPicture(img, read);
  return { name: `${nameOf(img, "") || "picture"}.${ext}`, kind: "picture", blob };
}

const reasonOf = (error: unknown): string => (error instanceof Error && error.message ? error.message : String(error));

/**
 * Every diagram, chart and picture of a document as a file: also those in
 * tabs, folds and parts far down that are not on the screen. One that fails is
 * reported in `skipped` and the rest goes on.
 */
export async function exportImages(root: HTMLElement, options: ExportOptions = {}): Promise<ExportedImages> {
  const { format = "png", only } = options;
  const files: ImageFile[] = [];
  const skipped: SkippedImage[] = [];
  const names = new UniqueNames();
  const pictures = new Set<string>();
  const scroll = keepScroll(root);
  const restore = await drawEverything(root);
  try {
    const wanted = find(root).filter((f) => !only || only.includes(f.kind));
    for (const [i, { el, kind, name, state }] of wanted.entries()) {
      options.onProgress?.(i, wanted.length);
      const base = name || kind;
      try {
        if (state === "small" && isPicture(el)) throw new Error(`It is ${el.naturalWidth} × ${el.naturalHeight} pixels: a picture this small that the document does not name is taken for an icon.`);
        if (state !== "ready") throw new Error(state === "loading" ? STILL_LOADING : NOT_DRAWN);
        if (isPicture(el)) {
          const address = attr(el, PICTURE_SRC_ATTR) || el.currentSrc || el.src;
          if (pictures.has(address)) continue; // the same picture again
          pictures.add(address);
          const { blob, ext } = await readPicture(el, options.readPicture);
          files.push({ name: names.take(base, ext), kind, blob });
        } else {
          const drawing = await drawVisual(el);
          files.push({ name: names.take(base, format), kind, blob: format === "svg" ? svgBlob(drawing) : await toPng(drawing) });
        }
      } catch (error) {
        skipped.push({ name: base, kind, reason: reasonOf(error) });
      }
      // Lets the page breathe between two drawings.
      await pause(0);
    }
    options.onProgress?.(wanted.length, wanted.length);
  } finally {
    restore();
    scroll();
  }
  return { files, skipped };
}

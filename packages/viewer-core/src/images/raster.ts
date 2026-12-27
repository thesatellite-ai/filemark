import type { Drawing } from "./draw";

/** Twice the size is sharp on every screen; a small drawing gets more. */
const MIN_SCALE = 2;
const MAX_SCALE = 4;
const GOOD_WIDTH = 1600;
/** Beyond this, browsers give back an empty canvas. */
const MAX_SIDE = 16000;
const MAX_PIXELS = 200_000_000;

/** How many pixels one CSS pixel becomes. */
export function pngScale(width: number, height: number): number {
  const wanted = Math.min(MAX_SCALE, Math.max(MIN_SCALE, GOOD_WIDTH / width));
  return Math.min(wanted, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_PIXELS / (width * height)));
}

export async function toPng({ svg, width, height }: Drawing): Promise<Blob> {
  const scale = pngScale(width, height);
  const image = new Image();
  // A size of its own makes the browser draw at full sharpness instead of enlarging.
  image.width = Math.round(width * scale);
  image.height = Math.round(height * scale);
  // A blob: address would lock the canvas in some browsers; data: does not.
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  try {
    await image.decode();
  } catch {
    throw new Error("The browser could not draw it.");
  }
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The browser could not draw it.");
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  canvas.width = canvas.height = 0; // gives the memory back now
  if (!blob) throw new Error("It is too large for a PNG. Try SVG.");
  return blob;
}

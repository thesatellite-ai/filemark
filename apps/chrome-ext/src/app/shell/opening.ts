/*
 * What the viewer shows between the click on a file and its text: never the
 * file before. A short file seen before is drawn in the same frame; a long one
 * waits until the sign that it is opening is on the screen.
 */

/** From this length on, drawing takes long enough to be seen (about 0.1 s and more). */
export const WAIT_FOR_PAINT_FROM_CHARS = 50_000;
/** Short texts kept, so a tab that comes back is drawn at once. */
const MAX_KEPT = 30;

const kept = new Map<string, string>();

/** Notes the text just drawn for a file; a long one is not kept. */
export function keepDrawnText(fileId: string, text: string): void {
  kept.delete(fileId);
  if (text.length >= WAIT_FOR_PAINT_FROM_CHARS) return;
  kept.set(fileId, text);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
}

/** The text a file had when last drawn. It may have changed since: read it again. */
export const drawnText = (fileId: string): string | undefined => kept.get(fileId);

/** A page in the background paints nothing; it goes on after this long. */
const NO_PAINT_MS = 100;

/** Once what React has just drawn is on the screen. */
export function afterPaint(): Promise<void> {
  return new Promise((done) => {
    const late = setTimeout(done, NO_PAINT_MS);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(late);
        done();
      }),
    );
  });
}

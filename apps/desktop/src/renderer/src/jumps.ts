import { SCROLL_CLAIM_EVENT } from "@filemark/core";

/*
 * Jumps to a line on their way. `open FILE:LINE` answers once the window has
 * the request, but the jump comes later: the file loads and is drawn first
 * (longer in a window just made). `view show` waits for it, so it does not
 * answer with the top of a file that is about to move.
 */

/** Longest wait for a jump to start: a line that is never found ends it. */
export const JUMP_LIMIT_MS = 3000;

/** The jump asked for last, until it starts. */
let jump: Promise<void> | null = null;

/** Notes a jump on its way. It has started when a scroll is claimed in the window (the viewer claims it as it jumps). */
export function jumpOnItsWay(): void {
  const started = new Promise<void>((resolve) => {
    const done = () => {
      document.removeEventListener(SCROLL_CLAIM_EVENT, done, true);
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(done, JUMP_LIMIT_MS);
    // Capture: a side's own claim (scrolling together) does not bubble.
    document.addEventListener(SCROLL_CLAIM_EVENT, done, true);
  });
  const mine: Promise<void> = started.then(() => {
    if (jump === mine) jump = null;
  });
  jump = mine;
}

/** Resolves once no jump is on its way. */
export async function jumpStarted(): Promise<void> {
  while (jump) await jump;
}

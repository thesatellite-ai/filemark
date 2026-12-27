import { AsyncLocalStorage } from "node:async_hooks";
import type { WebContents } from "electron";

/**
 * Whether work was set off by `filemark ui`. A person may be busy in another
 * app, so such work never brings a window forward, opens another app or a Mac
 * dialog, or touches the clipboard. What it left out is said in the answer.
 */
export interface Acting {
  contents: WebContents;
  /** One line each: what was not done, and what to use instead. */
  held: string[];
  copied: string[];
}

const work = new AsyncLocalStorage<Acting>();
let now: Acting | null = null;

/** The action this code runs for, or undefined when a person started it. */
export const acting = (): Acting | undefined => work.getStore();

export const startActing = (contents: WebContents): Acting => (now = { contents, held: [], copied: [] });

export function stopActing(act: Acting): void {
  if (now === act) now = null;
}

/** Runs what a page asks for. While an action runs there, it is the action's work. */
export function fromPage<T>(contents: WebContents, run: () => T): T {
  return now?.contents === contents ? work.run(now, run) : run();
}

export const asActing = <T>(act: Acting, run: () => T): T => work.run(act, run);

/** True when the work is an action's: `said` goes into its answer instead. */
export function heldBack(said: string): boolean {
  const act = acting();
  act?.held.push(said);
  return act !== undefined;
}

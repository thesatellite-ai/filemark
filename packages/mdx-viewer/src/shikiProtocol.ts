/**
 * Message protocol between the main thread (shikiPool.ts) and the highlight
 * worker (shiki.worker.ts). Kept in its own module so both sides share one
 * definition and the worker bundle pulls in no React/viewer code.
 */

export type ShikiTheme = "github-dark" | "github-light";

/** Main thread → worker. */
export type ToWorker =
  /** Preload these grammars so the first real block tokenizes without a load. */
  | { type: "warm"; langs: string[] }
  /** Tokenize one block. `id` is unique per pool. */
  | { type: "highlight"; id: number; code: string; lang: string; theme: ShikiTheme }
  /** The same, answered as colour runs instead of HTML (see ColourRuns). */
  | { type: "runs"; id: number; code: string; lang: string; theme: ShikiTheme };

/** One look of a run. */
export interface RunStyle {
  color: string;
  bold: boolean;
  underline: boolean;
}

/**
 * Where a piece of code is coloured, without any HTML: for a view that keeps
 * its text as plain text and paints the colours over it (the raw view of a
 * big file). Code in the theme's normal look has no run.
 */
export interface ColourRuns {
  /** The theme's normal text colour. */
  fg: string;
  styles: RunStyle[];
  /** Three numbers per run: its start, its end, and its style's index. Rising. */
  runs: Uint32Array;
}

/** Worker → main thread. */
export type FromWorker =
  /**
   * Sent right before the SYNCHRONOUS tokenize of job `id` begins (grammar
   * already loaded). The main thread starts that block's deadline on receipt, so
   * cold engine/grammar loading never counts against the deadline.
   * `firstUseMs` is set on a grammar's first block in this worker: how long one
   * word took, which is mostly compiling the grammar's rules (see shikiPool.ts).
   */
  | { type: "start"; id: number; firstUseMs?: number }
  | { type: "done"; id: number; html: string }
  | { type: "doneRuns"; id: number; runs: ColourRuns }
  /** Tokenizing threw; the caller falls back to plain text. */
  | { type: "error"; id: number };

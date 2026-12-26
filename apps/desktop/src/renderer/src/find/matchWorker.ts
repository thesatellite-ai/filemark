// Matches the page's text away from the window's thread: a regular expression
// that never ends can then be stopped by ending this worker.
import { compile, matchLine, type MatchOptions } from "../../../shared/textMatch";

export interface MatchJob {
  id: number;
  /** Lines joined with \n. */
  text: string;
  query: string;
  options: MatchOptions;
  max: number;
}

export type MatchAnswer =
  | { id: number; ok: true; spans: Int32Array; truncated: boolean }
  | { id: number; ok: false; error: string };

self.onmessage = (e: MessageEvent<MatchJob>) => {
  const { id, text, query, options, max } = e.data;
  const compiled = compile(query, options);
  if (!compiled.ok) {
    postMessage({ id, ok: false, error: compiled.error } satisfies MatchAnswer);
    return;
  }
  const out: number[] = [];
  let at = 0;
  let truncated = false;
  for (const line of text.split("\n")) {
    const room = max - out.length / 2;
    for (const [s, e] of matchLine(compiled.pattern, line, room + 1)) out.push(at + s, at + e);
    at += line.length + 1;
    if (out.length / 2 > max) {
      out.length = max * 2;
      truncated = true;
      break;
    }
  }
  const spans = Int32Array.from(out);
  postMessage({ id, ok: true, spans, truncated } satisfies MatchAnswer, { transfer: [spans.buffer] });
};

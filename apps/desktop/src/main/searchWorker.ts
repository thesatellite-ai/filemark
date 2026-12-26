// Searches files away from the main process, so a slow regular expression or a
// big project never holds up the windows or the command line. The main process
// ends this thread to cancel a search, or when one file takes too long.
import { readFileSync, statSync } from "node:fs";
import { parentPort, workerData } from "node:worker_threads";
import type { LineResult } from "../shared/requests/find";
import { compile, matchLine, mayMatch, splitLines, type MatchOptions, type Span } from "../shared/textMatch";

export interface SearchJob {
  files: { path: string; name: string }[];
  query: string;
  options: MatchOptions;
  /** Stop after this many matching lines (and file names). */
  maxLines: number;
  maxBytes: number;
  /** Also match the file names. */
  names: boolean;
  /** Files in groups (projects), each group with its own limit, so one group
   *  can't take every place. `of`: the group of each file. */
  groups?: { of: number[]; max: number };
}

export interface WorkerFileResult {
  index: number;
  /** The file's name matched (only when `names`). */
  name: Span[] | null;
  lines: LineResult[];
}

export type WorkerMessage =
  /** Sent before each file, so the main process can tell a stuck file. */
  | { type: "file"; index: number }
  | { type: "results"; files: WorkerFileResult[]; searched: number }
  /** `full`: the groups that reached their own limit. */
  | { type: "done"; searched: number; truncated: boolean; skipped: number[]; full: number[] }
  | { type: "error"; message: string };

const SEND_EVERY_MS = 40;
/** Matches counted in one line; a minified file can have far more. */
const MAX_PER_LINE = 10_000;
const SNIPPET_CHARS = 200;
const SNIPPET_LEAD_CHARS = 60;

/** The line cut around its first match, with the matches moved along. */
export function snippet(line: string, spans: Span[]): { text: string; spans: Span[] } {
  // As much of the line as fits, with some text before the match.
  let from = Math.max(0, Math.min(spans[0]![0] - SNIPPET_LEAD_CHARS, line.length - SNIPPET_CHARS));
  while (from < spans[0]![0] && /\s/.test(line[from]!)) from++;
  const to = Math.min(line.length, from + SNIPPET_CHARS);
  const text = line.slice(from, to).trimEnd();
  const kept = spans.filter(([s]) => s < from + text.length).map(([s, e]): Span => [s - from, Math.min(e, to) - from]);
  return { text, spans: kept };
}

/** Read in one go: this thread does nothing else, and for many small files it
 *  is several times faster than reading with promises. */
function read(path: string, maxBytes: number): string | null {
  try {
    // Checked before opening: opening a named pipe would hang.
    const s = statSync(path);
    if (!s.isFile() || s.size > maxBytes) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function run(job: SearchJob, post: (m: WorkerMessage) => void): void {
  const compiled = compile(job.query, job.options);
  if (!compiled.ok) return post({ type: "error", message: compiled.error });
  const { pattern } = compiled;
  let found = 0;
  let sentFirst = false;
  let pending: WorkerFileResult[] = [];
  let sentAt = Date.now();
  const skipped: number[] = [];
  const flush = (searched: number): void => {
    if (pending.length) post({ type: "results", files: pending, searched });
    sentFirst ||= pending.length > 0;
    pending = [];
    sentAt = Date.now();
  };
  // At the limit, one more match tells whether there are more.
  let more = false;
  const inGroup: number[] = [];
  const full = new Set<number>();
  const add = (index: number): boolean => {
    const group = job.groups?.of[index];
    if (group !== undefined) {
      if (full.has(group)) return false;
      if ((inGroup[group] ?? 0) >= job.groups!.max) {
        full.add(group);
        return false;
      }
    }
    if (found >= job.maxLines) more = true;
    else {
      found++;
      if (group !== undefined) inGroup[group] = (inGroup[group] ?? 0) + 1;
    }
    return !more;
  };
  for (let index = 0; index < job.files.length && !more; index++) {
    post({ type: "file", index });
    const group = job.groups?.of[index];
    // A group that is full: the rest of its files are left out.
    if (group !== undefined && full.has(group)) continue;
    const text = read(job.files[index]!.path, job.maxBytes);
    const name = job.names ? matchLine(pattern, job.files[index]!.name) : [];
    const result: WorkerFileResult = { index, name: name.length && add(index) ? name : null, lines: [] };
    if (text === null) skipped.push(index);
    else if (!more && !(group !== undefined && full.has(group)) && mayMatch(pattern, job.options, text)) {
      const lines = splitLines(text);
      for (let i = 0; i < lines.length; i++) {
        const spans = matchLine(pattern, lines[i]!, MAX_PER_LINE);
        if (!spans.length) continue;
        if (!add(index)) break;
        result.lines.push({ line: i + 1, column: spans[0]![0] + 1, count: spans.length, ...snippet(lines[i]!, spans) });
      }
    }
    if (result.name || result.lines.length) pending.push(result);
    // The first results go out at once, the rest a few times a second.
    if (pending.length && (!sentFirst || more || Date.now() - sentAt > SEND_EVERY_MS)) flush(index + 1);
    if (more) return post({ type: "done", searched: index + 1, truncated: true, skipped, full: [...full] });
  }
  flush(job.files.length);
  post({ type: "done", searched: job.files.length, truncated: full.size > 0, skipped, full: [...full] });
}

if (parentPort) {
  const port = parentPort;
  try {
    run(workerData as SearchJob, (m) => port.postMessage(m));
  } catch (err) {
    port.postMessage({ type: "error", message: err instanceof Error ? err.message : String(err) } satisfies WorkerMessage);
  }
}

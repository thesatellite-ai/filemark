import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { FileEntry } from "../shared/contract";
import { PLAIN, type MatchOptions } from "../shared/textMatch";
import { MAX_READ_BYTES } from "../shared/readLimit";
import { UserError } from "./errors";
import type { SearchJob, WorkerFileResult, WorkerMessage } from "./searchWorker";

export const MAX_SEARCH_BYTES = MAX_READ_BYTES;
/** One file may take this long. Only a regular expression that tries without
 *  end gets near it: 16 MB of text with an ordinary one takes well under 1 s. */
const STUCK_MS = 4000;

export interface SearchFile {
  entry: Pick<FileEntry, "relPath">;
  path: string;
}

export interface SearchRun {
  /** Resolves when the search ends; rejects with what went wrong. */
  /** `full`: the groups that reached their own limit. */
  done: Promise<{ searched: number; truncated: boolean; skipped: number[]; cancelled: boolean; full: number[] }>;
  /** Stops it at once. `done` then resolves with `cancelled`. */
  cancel(): void;
}

/**
 * Searches in a thread of its own and hands over results while it goes. A
 * file that takes longer than STUCK_MS ends the search with an error that
 * names it, so a regular expression that never finishes can't hang anything.
 */
export function runSearch(
  files: SearchFile[],
  query: string,
  options: MatchOptions,
  limits: { maxLines: number; names: boolean; groups?: { of: number[]; max: number } },
  onResults: (results: WorkerFileResult[], searched: number) => void,
): SearchRun {
  const job: SearchJob = {
    files: files.map((f) => ({ path: f.path, name: f.entry.relPath })),
    query,
    options,
    maxLines: limits.maxLines,
    maxBytes: MAX_SEARCH_BYTES,
    names: limits.names,
    ...(limits.groups && { groups: limits.groups }),
  };
  const worker = new Worker(join(__dirname, "searchWorker.cjs"), { workerData: job });
  let settle: (cancelled: boolean) => void = () => {};
  const done = new Promise<{ searched: number; truncated: boolean; skipped: number[]; cancelled: boolean; full: number[] }>((resolve, reject) => {
    let current = -1;
    let timer: NodeJS.Timeout | undefined;
    const watch = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const name = files[current]?.entry.relPath ?? "a file";
        end(() =>
          reject(
            new UserError(
              "invalid",
              options.regex
                ? `The regular expression takes too long in ${name}. Some, like (a+)+$, try without end: make it simpler.`
                : `Searching ${name} takes too long.`,
            ),
          ),
        );
      }, STUCK_MS);
    };
    let ended = false;
    const end = (then: () => void): void => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      void worker.terminate();
      then();
    };
    settle = (cancelled) => end(() => resolve({ searched: 0, truncated: false, skipped: [], cancelled, full: [] }));
    watch();
    worker.on("message", (m: WorkerMessage) => {
      if (ended) return;
      switch (m.type) {
        case "file":
          current = m.index;
          watch();
          break;
        case "results":
          onResults(m.files, m.searched);
          break;
        case "done":
          end(() => resolve({ searched: m.searched, truncated: m.truncated, skipped: m.skipped, cancelled: false, full: m.full }));
          break;
        case "error":
          end(() => reject(new UserError("invalid", m.message)));
          break;
      }
    });
    worker.on("error", (err) => end(() => reject(err)));
    worker.on("exit", () => end(() => reject(new Error("The search stopped."))));
  });
  return { done, cancel: () => settle(true) };
}

export interface SearchHit {
  /** Only when searching every project: its name and id. */
  project?: string;
  projectId?: string;
  path: string;
  /** Null when only the file's path matched. */
  line: number | null;
  column: number | null;
  text: string;
}

export interface SearchResult {
  hits: SearchHit[];
  /** True when there may be more hits than the limit allowed. */
  truncated: boolean;
  /** Files not searched because they are too large or unreadable. */
  skipped: string[];
}

/** Finds text in file paths and in file content, for the command line.
 *  `tag`: what each hit of a file says first (its project). */
export async function searchFiles<F extends SearchFile>(
  files: F[],
  query: string,
  limit: number,
  options: MatchOptions = PLAIN,
  tag: (file: F) => Pick<SearchHit, "project" | "projectId"> = () => ({}),
): Promise<SearchResult> {
  const hits: SearchHit[] = [];
  const run = runSearch(files, query, options, { maxLines: limit, names: true }, (results) => {
    for (const r of results) {
      const file = files[r.index]!;
      const { path, entry } = file;
      const first = tag(file);
      if (r.name) hits.push({ ...first, path, line: null, column: null, text: entry.relPath });
      for (const l of r.lines) hits.push({ ...first, path, line: l.line, column: l.column, text: l.text.trim() });
    }
  });
  const { truncated, skipped } = await run.done;
  return { hits, truncated, skipped: skipped.map((i) => files[i]!.path) };
}

/**
 * Shares `limit` places between groups that found `counts` hits: each gets an
 * equal part, and what a small group does not use goes to the others. A group
 * with hits gets at least one place while there are places left.
 */
export function fairShare(counts: number[], limit: number): number[] {
  const share = counts.map(() => 0);
  let left = Math.max(0, limit);
  let open = counts.map((_, i) => i).filter((i) => counts[i]! > 0);
  while (left > 0 && open.length) {
    const each = Math.max(1, Math.floor(left / open.length));
    for (const i of open) {
      if (left === 0) break;
      const give = Math.min(each, counts[i]! - share[i]!, left);
      share[i]! += give;
      left -= give;
    }
    open = open.filter((i) => share[i]! < counts[i]!);
  }
  return share;
}

import { useLibrary } from "@/app/store";
import type { FileEntry } from "../../shared/contract";
import { bridge } from "./bridge";
import { fileId, filesOnDisk } from "./library";

/**
 * Reads the text of a whole project in the background, for indexes that need
 * every file and not only the open ones. Reads only files whose size or time
 * changed since it last looked, a few at a time, so the window stays quick.
 */
export interface ProjectReading<T> {
  /** Reads only while this is true; asked again whenever the files change. */
  wanted(): boolean;
  /** Which files it needs. */
  include(entry: FileEntry): boolean;
  /** Turns a file's text into what the index keeps. Called as each file
   *  arrives, so the work is spread out and never holds the window long. */
  prepare(entry: FileEntry, text: string): T;
  /** What was read since last time, and the ids of files that are gone or
   *  could not be read. Called every SHOW_EVERY_MS while it reads, and at the end. */
  take(read: Map<string, T>, removed: Set<string>): void;
  progress?(progress: { done: number; total: number } | null): void;
}

export const MAX_READ_BYTES = 5 * 1024 * 1024; // as in search
/** Each reply is its own event, so clicks and keys get their turn in between. */
const READ_AT_ONCE = 8;
const SHOW_EVERY_MS = 700;
/** A read can fail for a moment (too many files open while a big folder is
 *  scanned): such a file is tried again a few times. */
const RETRY_MS = 2000;
const MAX_TRIES = 3;
const decoder = new TextDecoder();

/** Starts reading when wanted and keeps up with the files. Returns a function
 *  that looks again, for when `wanted` turns true. */
export function keepProjectRead<T>(reading: ProjectReading<T>): () => void {
  const stamps = new Map<string, string>();
  /** Failed reads of a file in its present version (size and time). */
  const failed = new Map<string, { stamp: string; tries: number }>();
  let running = false;
  let again = false;

  async function update(): Promise<void> {
    if (!reading.wanted()) return;
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      do {
        again = false;
        await readChanged();
      } while (again);
    } finally {
      running = false;
      reading.progress?.(null);
    }
  }

  async function readChanged(): Promise<void> {
    const present = new Set<string>();
    const queue: { id: string; entry: FileEntry; stamp: string }[] = [];
    for (const entry of filesOnDisk()) {
      if (!reading.include(entry)) continue;
      const id = fileId(entry);
      present.add(id);
      const stamp = `${entry.size}:${entry.mtimeMs}`;
      if (stamps.get(id) !== stamp) queue.push({ id, entry, stamp });
    }
    const removed = new Set([...stamps.keys()].filter((id) => !present.has(id)));
    for (const id of removed) stamps.delete(id);
    for (const id of failed.keys()) if (!present.has(id)) failed.delete(id);
    let retry = false;
    if (queue.length === 0 && removed.size === 0) return;

    const total = queue.length;
    let done = 0;
    let next = 0;
    let found = new Map<string, T>();
    let shownAt = performance.now();
    const show = (): void => {
      reading.take(found, removed);
      found = new Map();
      removed.clear();
      shownAt = performance.now();
    };
    const worker = async (): Promise<void> => {
      for (let item = queue[next++]; item; item = queue[next++]) {
        const { id, entry, stamp } = item;
        try {
          // Read first: `found` is a new map after another worker showed it.
          const bytes = await bridge.readFile({ folderId: entry.folderId, relPath: entry.relPath });
          found.set(id, reading.prepare(entry, decoder.decode(bytes)));
          stamps.set(id, stamp);
          failed.delete(id);
        } catch {
          // Gone or not readable: tried again soon, then only when it changes.
          removed.add(id);
          const before = failed.get(id);
          const tries = before?.stamp === stamp ? before.tries + 1 : 1;
          failed.set(id, { stamp, tries });
          if (tries < MAX_TRIES) retry = true;
          else stamps.set(id, stamp);
        }
        done++;
        if (performance.now() - shownAt < SHOW_EVERY_MS) continue;
        show();
        reading.progress?.({ done, total });
      }
    };
    if (total > READ_AT_ONCE) reading.progress?.({ done, total });
    await Promise.all(Array.from({ length: READ_AT_ONCE }, worker));
    show();
    if (retry) window.setTimeout(() => void update(), RETRY_MS);
  }

  useLibrary.subscribe((now, before) => {
    if (now.files !== before.files) void update();
  });
  void update();
  return () => void update();
}

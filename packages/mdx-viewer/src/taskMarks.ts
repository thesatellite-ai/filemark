import type { StorageAdapter } from "@filemark/core";

/**
 * The reader's own ticks of one document, kept in one stored object
 * (`fv:task:v2:<fileId>`, keyed by line).
 *
 * Showing: every checkbox of the document shares one copy, read once, so a
 * file with many tasks is not read once per box.
 *
 * Keeping: a box never stores that copy. Its change (set or remove one key)
 * waits in a list; one write at a time reads the stored object fresh, applies
 * only the waiting changes and stores it. So boxes changing together, the same
 * file open in another tab, window or panel, or a first read that failed never
 * bring back a removed tick or wipe one stored elsewhere. Between that fresh
 * read and the write, another process can still store its own change, which
 * this write then covers; that gap is a few milliseconds and accepted.
 */

export type Marks = Record<string, boolean>;

// v2 storage key: bumped from v1 (which used DOM-position indices and leaked
// across files mounted in the same tab session). Old v1 data is ignored.
export const taskKey = (fileId: string): string => `fv:task:v2:${fileId}`;

/** A waiting change of one key. `seen`: remove only if the stored value is
 *  still this one (a removal because the file now says the same must not
 *  remove a newer tick from another tab). */
interface Change {
  value: boolean | undefined;
  seen?: boolean;
}

interface Doc {
  marks: Promise<Marks>;
  /** Boxes of the document in the page. */
  users: number;
  pending: Map<string, Change>;
  writing: Promise<void> | null;
}

const docs = new WeakMap<StorageAdapter, Map<string, Doc>>();

function docOf(storage: StorageAdapter, fileId: string): Doc {
  let byFile = docs.get(storage);
  if (!byFile) docs.set(storage, (byFile = new Map()));
  let doc = byFile.get(fileId);
  if (!doc) {
    const marks = storage.get<Marks>(taskKey(fileId)).then(
      (kept) => ({ ...(kept ?? {}) }),
      () => ({}),
    );
    doc = { marks, users: 0, pending: new Map(), writing: null };
    byFile.set(fileId, doc);
  }
  return doc;
}

/** Forgets the copy once no box uses it and nothing waits: the next box to
 *  appear reads what other pages may have kept since. */
function forget(storage: StorageAdapter, fileId: string, doc: Doc): void {
  if (doc.users || doc.writing || doc.pending.size) return;
  const byFile = docs.get(storage);
  if (byFile?.get(fileId) === doc) byFile.delete(fileId);
}

function apply(stored: Marks, changes: Map<string, Change>): void {
  for (const [key, { value, seen }] of changes) {
    if (value !== undefined) stored[key] = value;
    else if (seen === undefined || stored[key] === seen) delete stored[key];
  }
}

function write(storage: StorageAdapter, fileId: string, doc: Doc): Promise<void> {
  doc.writing ??= (async () => {
    // Changes made in the same moment go out in one write.
    await new Promise((done) => setTimeout(done, 0));
    while (doc.pending.size) {
      const changes = new Map(doc.pending);
      doc.pending.clear();
      try {
        const stored = { ...((await storage.get<Marks>(taskKey(fileId))) ?? {}) };
        apply(stored, changes);
        await storage.set(taskKey(fileId), stored);
        // The shared copy follows what is stored now.
        const marks = await doc.marks;
        for (const key of Object.keys(marks)) if (!(key in stored)) delete marks[key];
        Object.assign(marks, stored);
        // Changes made while this write was out are still to come.
        apply(marks, doc.pending);
      } catch {
        // Not kept: the changes wait (behind any newer one of the same key)
        // and go out with the next change.
        for (const [key, change] of changes) if (!doc.pending.has(key)) doc.pending.set(key, change);
        break;
      }
    }
    doc.writing = null;
    forget(storage, fileId, doc);
  })();
  return doc.writing;
}

/** A box of the document appears; the returned function is for when it goes. */
export function holdTaskMarks(storage: StorageAdapter, fileId: string): () => void {
  const doc = docOf(storage, fileId);
  doc.users++;
  return () => {
    doc.users--;
    forget(storage, fileId, doc);
  };
}

/** The reader's ticks of the document, as shared by its boxes. */
export function readMarks(storage: StorageAdapter, fileId: string): Promise<Marks> {
  return docOf(storage, fileId).marks;
}

/**
 * Sets (true or false) or removes (undefined) the reader's tick of one task.
 * `seen`, for a removal: remove only while the stored tick is still this one.
 */
export async function setMark(storage: StorageAdapter, fileId: string, key: string, value: boolean | undefined, seen?: boolean): Promise<void> {
  const doc = docOf(storage, fileId);
  const marks = await doc.marks;
  if (value === undefined) delete marks[key];
  else marks[key] = value;
  doc.pending.set(key, { value, ...(value === undefined && seen !== undefined && { seen }) });
  await write(storage, fileId, doc);
}

import { fileId, type FileEntry } from "./contract";

/**
 * A file is unread when it changed on disk after it was last read. Files
 * never read count as read up to `since`: the moment the project started
 * keeping track, or "mark all as read" was last used. So a project with
 * thousands of files does not start with thousands of dots.
 */
export interface ReadState {
  since: number;
  /** The file's change time when it was last shown, by file id. */
  read: Record<string, number>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export const isReadState = (v: unknown): v is ReadState =>
  isObject(v) && typeof v.since === "number" && isObject(v.read) && Object.values(v.read).every((n) => typeof n === "number");

export const isUnread = (file: FileEntry, state: ReadState): boolean => file.mtimeMs > (state.read[fileId(file)] ?? state.since);

/** After "mark all as read": nothing is unread, also a file dated ahead of the clock. */
export const allRead = (files: Iterable<FileEntry>): ReadState => {
  let since = Date.now();
  for (const f of files) since = Math.max(since, f.mtimeMs);
  return { since, read: {} };
};

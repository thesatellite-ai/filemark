import type { FileEntry } from "../shared/contract";
import { readProjectFile } from "./files";

const MAX_SEARCH_BYTES = 5 * 1024 * 1024;
const SNIPPET_CHARS = 200;
/** How much of the line is shown in front of the match. */
const SNIPPET_LEAD_CHARS = 60;
const READ_AT_ONCE = 32;

export interface SearchHit {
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

/** Finds a phrase, in any letter case, in file paths and in file content. */
export async function searchFiles(
  files: { entry: FileEntry; path: string }[],
  query: string,
  limit: number,
): Promise<SearchResult> {
  const needle = query.toLowerCase();
  const result: SearchResult = { hits: [], truncated: false, skipped: [] };
  const add = (hit: SearchHit): boolean => {
    if (result.hits.length >= limit) {
      result.truncated = true;
      return false;
    }
    result.hits.push(hit);
    return true;
  };
  const texts: Promise<string | null>[] = [];
  const read = async (file: { entry: FileEntry; path: string }): Promise<string | null> => {
    if (file.entry.size > MAX_SEARCH_BYTES) return null;
    try {
      return (await readProjectFile(file.path)).toString("utf8");
    } catch {
      return null;
    }
  };
  for (const [index, { entry, path }] of files.entries()) {
    // Read ahead a few files, but report in list order.
    while (texts.length < Math.min(files.length, index + READ_AT_ONCE)) texts.push(read(files[texts.length]!));
    const text = await texts[index]!;
    texts[index] = Promise.resolve(null);
    if (entry.relPath.toLowerCase().includes(needle) && !add({ path, line: null, column: null, text: entry.relPath })) return result;
    if (text === null) {
      result.skipped.push(path);
      continue;
    }
    if (!text.toLowerCase().includes(needle)) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const at = lines[i]!.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      const from = Math.max(0, at - SNIPPET_LEAD_CHARS);
      const snippet = lines[i]!.slice(from, from + SNIPPET_CHARS).trim();
      if (!add({ path, line: i + 1, column: at + 1, text: snippet })) return result;
    }
  }
  return result;
}

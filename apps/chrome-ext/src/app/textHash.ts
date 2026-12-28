/**
 * FNV-1a 32-bit hash of a file's text, for "has this file changed?" checks.
 *
 * The task index and the link index both hash the text a file was opened
 * with, and the task index did it twice (the check, then the new cell): on a
 * 5 MB file that was three passes of about 100 ms each on the page's thread.
 * The last text and its hash are kept, so the same text is hashed once; a
 * string compare of the very same text is a pointer check in the engine.
 * They are forgotten after a few seconds: both asks come as the file opens,
 * and a closed file's text must not stay in memory.
 * See packages/mdx-viewer/BIG_FILES.md, "Findings".
 */
let lastText: string | null = null;
let lastHash = "";
let forget = 0;
const KEPT_MS = 10_000;

export function textHash(s: string): string {
  if (s === lastText) return lastHash;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  lastText = s;
  lastHash = h.toString(16).padStart(8, "0");
  clearTimeout(forget);
  forget = setTimeout(() => (lastText = null), KEPT_MS) as unknown as number;
  return lastHash;
}

/**
 * The first part of a long document, read on the page at once so the first
 * screen shows while the reading worker reads the whole of it.
 */

/** About a first screen and more: read in well under 100 ms. */
export const FIRST_PART_CHARS = 30_000;

/**
 * Splits `body` into the part to draw and the rest, at most `limit`
 * characters drawn. The cut is at the start of a line, outside a code fence:
 * before the last heading in reach, else after the last blank line, else
 * after the last line that fits. A body within the limit is all drawn.
 */
export function firstPart(body: string, limit = FIRST_PART_CHARS): { drawn: string; rest: string } {
  if (body.length <= limit) return { drawn: body, rest: "" };
  let fence: string | null = null;
  let heading = -1;
  let blank = -1;
  let line = -1;
  for (let at = 0; at < limit; ) {
    const end = body.indexOf("\n", at);
    const next = end === -1 ? body.length : end + 1;
    if (next > limit) break;
    const text = body.slice(at, end === -1 ? body.length : end);
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence !== null) {
      if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null;
    } else if (mark) {
      fence = mark;
    } else {
      if (/^#{1,6}\s/.test(text) && at > 0) heading = at;
      if (text.trim() === "") blank = next;
    }
    if (fence === null) line = next;
    at = next;
  }
  const cut = heading > 0 ? heading : blank > 0 ? blank : line > 0 ? line : limit;
  return { drawn: body.slice(0, cut), rest: body.slice(cut) };
}

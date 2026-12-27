import { inOneForm, nfc } from "./sameText";

/**
 * The one rule for what matches, used by find in page, the search panel and
 * the command line, so that their counts agree:
 *
 * - The text is matched line by line. A match never crosses a line break.
 * - Without "match case", capitals don't matter (Unicode-aware).
 * - "Whole word": no letter, digit or "_" right before or after the match.
 * - A regular expression is JavaScript's, with the `u` flag. Empty matches
 *   are skipped.
 * - An accented letter matches in either Unicode form ("é" as one letter, or
 *   "e" and an accent); spans are always of the text as written.
 */

export interface MatchOptions {
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
}

export const PLAIN: MatchOptions = { matchCase: false, wholeWord: false, regex: false };

/** Start and end (exclusive) of one match in its line. */
export type Span = [start: number, end: number];

export type Compiled = { ok: true; pattern: RegExp } | { ok: false; error: string };

const WORD = String.raw`[\p{L}\p{N}_]`;
const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

export function compile(query: string, options: MatchOptions): Compiled {
  if (query === "") return { ok: false, error: "The search text is empty." };
  let source = options.regex ? nfc(query) : escape(nfc(query));
  if (options.wholeWord) source = `(?<!${WORD})(?:${source})(?!${WORD})`;
  try {
    return { ok: true, pattern: new RegExp(source, options.matchCase ? "gu" : "giu") };
  } catch (err) {
    const reason = err instanceof Error ? err.message.replace(/^Invalid regular expression: (\/.*\/[a-z]*: )?/, "") : String(err);
    return { ok: false, error: `This regular expression is not valid: ${reason}` };
  }
}

/** Every match in one line, at most `limit`. */
export function matchLine(pattern: RegExp, written: string, limit = Infinity): Span[] {
  const form = inOneForm(written);
  const spans = matchIn(pattern, form?.text ?? written, limit);
  return form ? spans.map(([s, e]): Span => [form.start[s]!, form.end[e - 1]!]) : spans;
}

function matchIn(pattern: RegExp, line: string, limit: number): Span[] {
  const spans: Span[] = [];
  pattern.lastIndex = 0;
  while (spans.length < limit) {
    const m = pattern.exec(line);
    if (!m) break;
    if (m[0] === "") {
      // An empty match would never move on.
      pattern.lastIndex = m.index + (line.codePointAt(m.index)! > 0xffff ? 2 : 1);
      if (pattern.lastIndex > line.length) break;
      continue;
    }
    spans.push([m.index, m.index + m[0].length]);
  }
  return spans;
}

/** Lines as the matcher sees them: split at \n, a \r before it dropped. */
export function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

/** True when a whole text may hold a match, so lines are only split for the
 *  texts that do. Exact for plain text; a regular expression always says yes,
 *  because its lookarounds see past a line's end in a whole text. */
export function mayMatch(pattern: RegExp, options: MatchOptions, text: string): boolean {
  if (options.regex) return true;
  pattern.lastIndex = 0;
  return pattern.test(nfc(text));
}

/**
 * Names and text are the same in either Unicode form: "é" written as one
 * letter, or as "e" followed by an accent (some disks and programs keep file
 * names that way). Only the comparing is done in one form (NFC); nothing on
 * disk is renamed and nothing shown changes.
 */

/** Text below U+0300 has no accent to join, so it is in one form already. */
const MAYBE_TWO_FORMS = /[^\u0000-\u02ff]/;

export const nfc = (text: string): string => (MAYBE_TWO_FORMS.test(text) ? text.normalize("NFC") : text);

/** For names: either form, any capitals. */
export const foldName = (text: string): string => nfc(text).toLowerCase();

/** Two names that mean the same, as most disks on a Mac see them. */
export const sameName = (a: string, b: string): boolean => a === b || foldName(a) === foldName(b);

let graphemes: Intl.Segmenter | null = null;

/**
 * A line in one form, with where each of its characters came from, so a match
 * found in it is a span of the line as written. Null when the line is in that
 * form already.
 */
export function inOneForm(line: string): { text: string; start: number[]; end: number[] } | null {
  if (!MAYBE_TWO_FORMS.test(line)) return null;
  const whole = line.normalize("NFC");
  if (whole === line) return null;
  graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
  let text = "";
  const start: number[] = [];
  const end: number[] = [];
  for (const { segment, index } of graphemes.segment(line)) {
    const one = segment.normalize("NFC");
    for (let k = 0; k < one.length; k++) {
      // Unchanged parts map one to one; a joined letter stands for all it was made of.
      const same = one === segment;
      start.push(same ? index + k : index);
      end.push(same ? index + k + 1 : index + segment.length);
    }
    text += one;
  }
  return { text, start, end };
}

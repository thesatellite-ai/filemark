/** A word with ⌘ ⌥ ⇧ or ⌃ in it is a key, such as "⌘P" or "⇧⌘F". */
const KEY_SIGN = /[⌘⌥⇧⌃]/;

const keyForm = (key: string): string => key.replace(/\s+/g, "").toUpperCase();

/** "⌃1…⌃9" is nine keys. */
function expand(key: string): string[] {
  const range = /^(.*?)(\d)…\1(\d)$/.exec(key);
  if (!range) return [key];
  const [, prefix, from, to] = range;
  return Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => `${prefix}${Number(from) + i}`);
}

/** A word that starts with it: "lock" finds "Lock this group", not "Blocked". */
function startsAWord(text: string, word: string): boolean {
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
    if (!/[\p{L}\p{N}]/u.test(text[at - 1]!)) return true;
  }
  return false;
}

/**
 * True when every typed word starts a word somewhere in the texts. A typed key must be
 * one of the keys exactly, so "⌘P" does not also find "⇧⌘P".
 * `pressed` is a key pressed on the Help page's key button; it can be a plain
 * key such as "R". The Help page and `filemark features` search the same way.
 */
export type Matches = (texts: (string | undefined)[], keys?: string[]) => boolean;

/** "⌘G or F4" is two keys; a key pressed after another ("⌘K then V") is not one key. */
const singleKeys = (keys: string[]): string[] =>
  keys
    .flatMap((k) => k.split(" or "))
    .filter((k) => !k.includes(" then "))
    .flatMap(expand)
    .map(keyForm);

export function matcher(query: string, pressed?: string): Matches {
  const words = query.trim().split(/\s+/).filter(Boolean);
  const keyWords = [...words.filter((w) => KEY_SIGN.test(w)), ...(pressed ? [pressed] : [])].map(keyForm);
  const textWords = words.filter((w) => !KEY_SIGN.test(w)).map((w) => w.toLowerCase());
  return (texts, keys = []) => {
    const shown = singleKeys(keys);
    if (!keyWords.every((k) => shown.includes(k))) return false;
    const all = ` ${texts.join(" ").toLowerCase()}`;
    return textWords.every((w) => startsAWord(all, w));
  };
}

/**
 * A search that is one key ("]", "R", "F4", "Esc", "⌘W"), as its key form; null
 * for words. Names such as "tab" or "end" stay words.
 */
function oneKey(query: string): string | null {
  const words = query.trim().split(/\s+/).filter(Boolean);
  if (words.length !== 1) return null;
  const word = words[0]!;
  return [...word].length === 1 || KEY_SIGN.test(word) || /^(F\d{1,2}|esc)$/i.test(word) ? keyForm(word) : null;
}

/**
 * Like `matcher`, but a search that is one key finds what has that key, and
 * the words only when nothing has it: "R" is the R key, not every "r" word.
 * `allKeys` are the keys of everything searched. The Help page and
 * `filemark shortcuts` and `features` search this way.
 */
export function keyOrText(query: string, pressed: string | undefined, allKeys: string[]): Matches {
  const key = pressed ? null : oneKey(query);
  if (key && singleKeys(allKeys).includes(key)) return matcher("", key);
  return matcher(query, pressed);
}

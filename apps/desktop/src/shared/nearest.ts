/** Edits (add, drop, change a letter) between two words. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length]!;
}

/** The known words closest to a mistyped one, best first. Empty when none is
 *  close enough to be what was meant. */
export function nearest(word: string, known: readonly string[], max = 3): string[] {
  const typed = word.toLowerCase();
  const allowed = Math.max(1, Math.floor(typed.length / 3));
  return known
    .map((k) => ({ k, d: k.toLowerCase().startsWith(typed) && typed.length > 1 ? 0 : distance(typed, k.toLowerCase()) }))
    .filter(({ d }) => d <= allowed)
    .sort((a, b) => a.d - b.d)
    .slice(0, max)
    .map(({ k }) => k);
}

/** " Did you mean …?" or nothing. */
export function didYouMean(word: string, known: readonly string[]): string {
  const close = nearest(word, known);
  return close.length ? ` Did you mean ${close.map((c) => `"${c}"`).join(" or ")}?` : "";
}

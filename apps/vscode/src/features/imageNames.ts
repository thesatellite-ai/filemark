// Pure helpers for saving preview images, split out so they can be tested
// without the vscode API.

/** A name not in `taken`: "plan.png", then "plan-2.png", "plan-3.png"… */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 2; ; n++) {
    const next = `${stem}-${n}${ext}`;
    if (!taken.has(next)) return next;
  }
}

/** Keeps only the last part of a name, so a file can't land outside the
 *  folder the reader picked. */
export function plainName(name: string): string {
  const last = name.split(/[\\/]/).pop()?.trim() ?? "";
  return last && last !== "." && last !== ".." ? last : "image";
}

/** The save dialog's file type filter for one file. */
export function filterFor(name: string): Record<string, string[]> | undefined {
  const ext = name.slice(name.lastIndexOf(".") + 1).toLowerCase();
  if (!ext || ext === name.toLowerCase()) return undefined;
  return { [ext.toUpperCase()]: [ext] };
}

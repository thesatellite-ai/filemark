import { foldName } from "./sameText";

/**
 * Which files a search looks at. The search panel's two fields and the
 * command line's --type and --exclude both end up here.
 *
 * - A file ending ("md", ".md", "*.md") keeps only files with that ending.
 * - Any other word is a path: "docs", "notes/old", "plan.md". It names the
 *   file when its path holds those names one after the other, anywhere, so
 *   "old" is every directory called "old". The folder's own name counts as
 *   the first part of the path.
 * - Capitals and the Unicode form of accents don't matter, as on the Mac's disks.
 */
export interface FileFilter {
  include: { types: string[]; paths: string[][] };
  exclude: { types: string[]; paths: string[][] };
}

/** "docs, *.md" -> its words, separated by commas. */
export const words = (field: string): string[] => field.split(",").map((w) => w.trim()).filter(Boolean);

function part(list: string[]): FileFilter["include"] {
  const types: string[] = [];
  const paths: string[][] = [];
  for (const word of list) {
    const ending = /^\*?\.([^./*]+)$/.exec(word);
    if (ending) types.push(ending[1]!.toLowerCase());
    else {
      const names = foldName(word).split("/").filter((n) => n && n !== ".");
      if (names.length) paths.push(names);
    }
  }
  return { types, paths };
}

export function makeFilter(include: string[], exclude: string[], types: string[] = []): FileFilter {
  const inc = part(include);
  inc.types.push(...types.map((t) => t.replace(/^\*?\./, "").toLowerCase()));
  return { include: inc, exclude: part(exclude) };
}

/** True when the names of `inside` follow each other somewhere in `names`. */
function holds(names: string[], inside: string[]): boolean {
  for (let i = 0; i + inside.length <= names.length; i++) {
    if (inside.every((n, k) => names[i + k] === n)) return true;
  }
  return false;
}

export function keeps(filter: FileFilter, folderName: string, relPath: string): boolean {
  const names = [foldName(folderName), ...foldName(relPath).split("/")];
  const ending = names.at(-1)!.includes(".") ? names.at(-1)!.split(".").pop()! : "";
  const { include, exclude } = filter;
  if (include.types.length && !include.types.includes(ending)) return false;
  if (include.paths.length && !include.paths.some((p) => holds(names, p))) return false;
  if (exclude.types.includes(ending)) return false;
  return !exclude.paths.some((p) => holds(names, p));
}

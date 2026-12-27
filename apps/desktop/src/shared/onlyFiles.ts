/**
 * A project can have single files of a folder without the rest of it: a file
 * dropped on its window from somewhere else. Such a folder entry names them in
 * `only`, and everything asks here what the entry holds.
 */
export interface MaybeOnly {
  only?: string[];
}

/** Whether a relative path is in the folder as the project has it. A folder
 *  named in `only` (one made here) brings everything in it. The place of a
 *  limited folder itself is not in the project: only its files are. */
export function holds(folder: MaybeOnly, relPath: string): boolean {
  return folder.only === undefined || folder.only.some((o) => relPath === o || relPath.startsWith(`${o}/`));
}

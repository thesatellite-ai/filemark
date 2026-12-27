import { foldName } from "../../../shared/sameText";

// The parts of the breadcrumbs and the lists they open, from the library's
// files alone: no drawing, so it is easy to test.

/** What the breadcrumbs need of a library file. */
export interface CrumbFile {
  id: string;
  name: string;
  /** Relative to its folder, with "/" between parts. */
  path: string;
  folderId: string | null;
}

export interface CrumbFolder {
  id: string;
  name: string;
  label?: string;
  /** Where it is on disk, shown on hover. */
  rootPath?: string;
}

/** A place a list can show: the project's folders, or one directory. */
export type Place = { kind: "folders" } | { kind: "dir"; folderId: string; dir: string };

export type Part =
  | { kind: "folder"; folder: CrumbFolder; label: string; title: string }
  | { kind: "dir"; folderId: string; dir: string; label: string; title: string }
  | { kind: "file"; file: CrumbFile; label: string; title: string };

export type Entry =
  | { kind: "folder"; id: string; label: string; title: string }
  | { kind: "dir"; folderId: string; dir: string; label: string; title: string }
  | { kind: "file"; id: string; label: string; title: string };

export const folderName = (folder: CrumbFolder): string => folder.label || folder.name;

/** "/root" + "a/b": the path shown on hover. Without a known root, the name. */
function diskPath(folder: CrumbFolder, rel: string): string {
  const root = folder.rootPath ?? folderName(folder);
  return rel ? `${root.replace(/\/$/, "")}/${rel}` : root;
}

/** Folder, each directory, then the file. */
export function partsOf(file: CrumbFile, folders: Record<string, CrumbFolder>): Part[] {
  const folder = file.folderId ? folders[file.folderId] : undefined;
  if (!folder) return [{ kind: "file", file, label: file.name, title: file.path || file.name }];
  const parts: Part[] = [{ kind: "folder", folder, label: folderName(folder), title: diskPath(folder, "") }];
  const dirs = file.path.split("/").slice(0, -1);
  dirs.forEach((label, i) => {
    const dir = dirs.slice(0, i + 1).join("/");
    parts.push({ kind: "dir", folderId: folder.id, dir, label, title: diskPath(folder, dir) });
  });
  parts.push({ kind: "file", file, label: file.name, title: diskPath(folder, file.path) });
  return parts;
}

/** The place whose list holds this part with its neighbours. */
export function placeOf(part: Part): Place {
  if (part.kind === "folder") return { kind: "folders" };
  const path = part.kind === "dir" ? part.dir : part.file.path;
  const folderId = part.kind === "dir" ? part.folderId : part.file.folderId;
  if (folderId === null) return { kind: "folders" };
  return { kind: "dir", folderId, dir: path.split("/").slice(0, -1).join("/") };
}

/** One level up, or null at the project's folders. */
export function parentOf(place: Place, folderCount: number): Place | null {
  if (place.kind === "folders") return null;
  if (place.dir) return { ...place, dir: place.dir.split("/").slice(0, -1).join("/") };
  // With one folder, its top is the top: a list of one folder says nothing.
  return folderCount > 1 ? { kind: "folders" } : null;
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

/** What a place holds: directories first, then files, each by name. */
export function entriesOf(place: Place, files: Iterable<CrumbFile>, folders: Record<string, CrumbFolder>): Entry[] {
  if (place.kind === "folders") {
    return Object.values(folders)
      .map<Entry>((f) => ({ kind: "folder", id: f.id, label: folderName(f), title: diskPath(f, "") }))
      .sort((a, b) => byName(a.label, b.label));
  }
  const folder = folders[place.folderId];
  if (!folder) return [];
  const prefix = place.dir ? `${place.dir}/` : "";
  const dirs = new Set<string>();
  const shown: Entry[] = [];
  for (const file of files) {
    if (file.folderId !== place.folderId || !file.path.startsWith(prefix)) continue;
    const rest = file.path.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash < 0) shown.push({ kind: "file", id: file.id, label: file.name, title: diskPath(folder, file.path) });
    else dirs.add(rest.slice(0, slash));
  }
  const dirEntries = [...dirs].map<Entry>((name) => {
    const dir = prefix + name;
    return { kind: "dir", folderId: place.folderId, dir, label: name, title: diskPath(folder, dir) };
  });
  return [...dirEntries.sort((a, b) => byName(a.label, b.label)), ...shown.sort((a, b) => byName(a.label, b.label))];
}

/** Is this entry the part itself (so its list marks it)? */
export function isPart(entry: Entry, part: Part): boolean {
  if (entry.kind === "folder") return part.kind === "folder" && part.folder.id === entry.id;
  if (entry.kind === "dir") return part.kind === "dir" && part.folderId === entry.folderId && part.dir === entry.dir;
  return part.kind === "file" && part.file.id === entry.id;
}

/**
 * Which directories to hide, `count` of them, when the line is too long: from
 * the middle, so the folder, the first directory and the ones near the file
 * stay as long as they can. Returns indexes into the directories.
 */
export function hiddenDirs(dirCount: number, count: number): number[] {
  const n = Math.min(count, dirCount);
  if (n <= 0) return [];
  // Keep the first directory while at least one other can go.
  const start = dirCount - n >= 1 ? 1 : 0;
  return Array.from({ length: n }, (_, i) => start + i);
}

/** Entries whose name holds what was typed, capitals and Unicode form aside, in order. */
export function filterEntries<T extends { label: string }>(entries: T[], typed: string): T[] {
  const q = foldName(typed.trim());
  if (!q) return entries;
  return entries.filter((e) => foldName(e.label).includes(q));
}

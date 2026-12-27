import type { Dirent } from "node:fs";
import { access, constants, lstat, open, readdir, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, sep } from "node:path";
import type { FileEntry, ProjectFolder } from "../shared/contract";
import { isNoiseDir, isRenderable } from "./fileRules";

/** A path may pass through this many symlinked folders. It bounds the walk when
 *  folders link to each other; plain loops are caught by the ancestor check. */
const MAX_LINK_HOPS = 3;
const MAX_READ_BYTES = 256 * 1024 * 1024;

export interface WalkedFile extends FileEntry {
  /** Catches an edit that keeps size and mtime, and an atomic replace. */
  ctimeMs: number;
}

export interface Walk {
  files: Map<string, WalkedFile>;
  /** Places reached through a symlink. macOS reports changes for the real
   *  location only, so each needs its own watcher. */
  links: { relPath: string; realPath: string; kind: "dir" | "file" }[];
  /** Every folder reached, relative paths: an empty one can still be shown. */
  dirs: Set<string>;
}

/** `all`: every file, not only the ones Filemark can show (the "show all files" switch). */
export async function walkFolder(folder: ProjectFolder, all = false): Promise<Walk> {
  const walk: Walk & { all: boolean } = { files: new Map(), links: [], dirs: new Set(), all };
  const root = await realpath(folder.path);
  if (folder.only) await visitOnly(folder, walk, folder.only, root);
  else await visit(folder, walk, folder.path, "", [root], 0);
  const { all: _all, ...out } = walk;
  return out;
}

/** Folders with no shown file anywhere below. */
export function emptyFolders(files: Iterable<string>, dirs: Iterable<string>): string[] {
  const full = new Set<string>();
  for (const relPath of files) {
    const parts = relPath.split("/");
    for (let i = 1; i < parts.length; i++) full.add(parts.slice(0, i).join("/"));
  }
  return [...dirs].filter((d) => !full.has(d)).sort();
}

async function visit(
  folder: ProjectFolder,
  walk: Walk & { all: boolean },
  dir: string,
  prefix: string,
  ancestors: string[],
  hops: number,
): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    // The top folder failing means "missing"; a subfolder that vanished or is
    // not readable only hides itself.
    if (prefix === "") throw err;
    return;
  }
  await Promise.all(entries.map((entry) => take(folder, walk, entry, join(dir, entry.name), prefix ? `${prefix}/${entry.name}` : entry.name, ancestors, hops)));
}

/** The named files (or folders) alone: the folder they are in is never listed, however large it is. */
async function visitOnly(folder: ProjectFolder, walk: Walk & { all: boolean }, only: string[], root: string): Promise<void> {
  await Promise.all(
    only.map(async (relPath) => {
      const path = resolveInFolder(folder, relPath);
      const entry = path && (await lstat(path).catch(() => null));
      if (!path || !entry) return; // not there now
      const [, ...above] = relPath.split("/").reverse();
      await take(folder, walk, Object.assign(entry, { name: basename(relPath) }), path, relPath, [join(root, ...above.reverse())], 0);
    }),
  );
}

type Entry = Pick<Dirent, "name" | "isDirectory" | "isFile" | "isSymbolicLink">;

async function take(folder: ProjectFolder, walk: Walk & { all: boolean }, entry: Entry, path: string, relPath: string, ancestors: string[], hops: number): Promise<void> {
  if (entry.isDirectory()) {
    if (isNoiseDir(entry.name)) return;
    walk.dirs.add(relPath);
    await visit(folder, walk, path, relPath, [...ancestors, join(ancestors[ancestors.length - 1]!, entry.name)], hops);
  } else if (entry.isFile()) {
    if (walk.all || isRenderable(entry.name)) await addFile(folder, walk, path, relPath);
  } else if (entry.isSymbolicLink()) {
    if (isNoiseDir(entry.name)) return;
    try {
      const target = await stat(path);
      const real = await realpath(path);
      if (target.isDirectory()) {
        const loops = ancestors.some((a) => a === real || a.startsWith(real + sep));
        if (loops || hops >= MAX_LINK_HOPS) return;
        walk.links.push({ relPath, realPath: real, kind: "dir" });
        walk.dirs.add(relPath);
        await visit(folder, walk, path, relPath, [...ancestors, real], hops + 1);
      } else if (target.isFile() && (walk.all || isRenderable(entry.name))) {
        walk.links.push({ relPath, realPath: real, kind: "file" });
        await addFile(folder, walk, path, relPath);
      }
    } catch {
      /* broken link */
    }
  }
}

/**
 * Whether the walk of a whole folder reaches this path and lists it, by the
 * same rules as `take`, without walking the rest. What is not there now counts
 * by its name: the folder shows it once it is back.
 */
export async function shownAs(folder: ProjectFolder, relPath: string, all: boolean): Promise<"file" | "folder" | null> {
  let path = folder.path;
  let hops = 0;
  const parts = relPath.split("/");
  try {
    const ancestors = [await realpath(folder.path)];
    for (const [i, name] of parts.entries()) {
      const last = i === parts.length - 1;
      path = join(path, name);
      const entry = await lstat(path).catch(() => null);
      if (!entry) return parts.slice(i, -1).some(isNoiseDir) || !(all || isRenderable(basename(relPath))) ? null : "file";
      const link = entry.isSymbolicLink();
      const target = link ? await stat(path) : entry;
      if ((link || target.isDirectory()) && isNoiseDir(name)) return null;
      if (!target.isDirectory()) return last && target.isFile() && (all || isRenderable(name)) ? "file" : null;
      const real = link ? await realpath(path) : join(ancestors.at(-1)!, name);
      if (link && (hops++ >= MAX_LINK_HOPS || ancestors.some((a) => a === real || a.startsWith(real + sep)))) return null;
      ancestors.push(real);
      await access(path, constants.R_OK);
    }
    return "folder";
  } catch {
    return null; // a broken link, or a folder that can't be read
  }
}

async function addFile(folder: ProjectFolder, walk: Walk, path: string, relPath: string): Promise<void> {
  const file = await statFile(folder, path, relPath);
  if (file) walk.files.set(relPath, file);
}

export async function statFile(folder: ProjectFolder, path: string, relPath: string): Promise<WalkedFile | null> {
  try {
    const s = await stat(path);
    if (!s.isFile()) return null;
    return { folderId: folder.id, relPath, name: basename(relPath), size: s.size, mtimeMs: s.mtimeMs, ctimeMs: s.ctimeMs };
  } catch {
    return null;
  }
}

/**
 * Absolute path for a file inside a folder, or null when the relative path
 * tries to leave it. Symlinks that sit in the folder are followed, as the walk
 * does: the user put them there.
 */
export function resolveInFolder(folder: ProjectFolder, relPath: string): string | null {
  if (!relPath || relPath.includes("\0") || isAbsolute(relPath)) return null;
  const parts = relPath.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return join(folder.path, ...parts);
}

export async function readProjectFile(path: string): Promise<Buffer> {
  // Checked before opening: opening a named pipe would hang.
  const s = await stat(path);
  if (!s.isFile()) throw new Error(`Not a file: ${path}`);
  if (s.size > MAX_READ_BYTES) throw new Error(`File is too large to show: ${path}`);
  const handle = await open(path, "r");
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

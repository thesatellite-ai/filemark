import { open, readdir, realpath, stat } from "node:fs/promises";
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
}

export async function walkFolder(folder: ProjectFolder): Promise<Walk> {
  const walk: Walk = { files: new Map(), links: [] };
  const root = await realpath(folder.path);
  await visit(folder, walk, folder.path, "", [root], 0);
  return walk;
}

async function visit(
  folder: ProjectFolder,
  walk: Walk,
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
  await Promise.all(
    entries.map(async (entry) => {
      const path = join(dir, entry.name);
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (isNoiseDir(entry.name)) return;
        await visit(folder, walk, path, relPath, [...ancestors, join(ancestors[ancestors.length - 1]!, entry.name)], hops);
      } else if (entry.isFile()) {
        if (isRenderable(entry.name)) await addFile(folder, walk, path, relPath);
      } else if (entry.isSymbolicLink()) {
        if (isNoiseDir(entry.name)) return;
        try {
          const target = await stat(path);
          const real = await realpath(path);
          if (target.isDirectory()) {
            const loops = ancestors.some((a) => a === real || a.startsWith(real + sep));
            if (loops || hops >= MAX_LINK_HOPS) return;
            walk.links.push({ relPath, realPath: real, kind: "dir" });
            await visit(folder, walk, path, relPath, [...ancestors, real], hops + 1);
          } else if (target.isFile() && isRenderable(entry.name)) {
            walk.links.push({ relPath, realPath: real, kind: "file" });
            await addFile(folder, walk, path, relPath);
          }
        } catch {
          /* broken link */
        }
      }
    }),
  );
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

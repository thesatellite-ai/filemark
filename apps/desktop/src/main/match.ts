import { realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, sep } from "node:path";
import type { FileAddress, Project, ProjectFolder } from "../shared/contract";
import { holds } from "../shared/onlyFiles";
import { sameName } from "../shared/sameText";

/** Real location, or the cleaned path itself when it is not on disk. A missing
 *  tail is kept, so a deleted file still maps to its folder. */
export function realPath(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), relative(parent, path));
  }
}

function inside(root: string, path: string): string | null {
  if (path === root) return "";
  const rel = relative(root, path);
  return rel && !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`) ? rel : null;
}

export interface FolderMatch {
  project: Project;
  folder: ProjectFolder;
  /** "" when the path is the folder itself. */
  relPath: string;
}

/** Every project folder that holds the path, deepest folder first; one with only
 *  some files in the project counts for those files alone. The path is
 *  tried as typed and at its real location, so links match either way. */
export function foldersContaining(projects: Project[], path: string): FolderMatch[] {
  const real = realPath(path);
  const found: (FolderMatch & { depth: number })[] = [];
  for (const project of projects) {
    for (const folder of project.folders) {
      const root = realPath(folder.path);
      const relPath = [inside(folder.path, path), inside(root, real)].find((rel) => rel !== null && holds(folder, rel));
      if (relPath != null) found.push({ project, folder, relPath, depth: root.split(sep).length });
    }
  }
  return found.sort((a, b) => b.depth - a.depth);
}

/** Projects with a whole folder in this one, or this one itself: adding it would overlap them. */
export function projectsInside(projects: Project[], dir: string): Project[] {
  const real = realPath(dir);
  return projects.filter((p) => p.folders.some((f) => !f.only && (inside(dir, f.path) !== null || inside(real, realPath(f.path)) !== null)));
}

export type ProjectMatch =
  | { kind: "one"; project: Project }
  | { kind: "none" }
  | { kind: "many"; projects: Project[] };

/** Finds a project by id, by name (any letter case, either Unicode form), or by a path inside it. */
export function matchProject(projects: Project[], key: string): ProjectMatch {
  const byId = projects.find((p) => p.id === key);
  if (byId) return { kind: "one", project: byId };
  if (isAbsolute(key)) {
    const matches = foldersContaining(projects, key);
    const depth = matches[0]?.folder.path;
    const best = matches.filter((m) => realPath(m.folder.path) === (depth ? realPath(depth) : ""));
    return toMatch([...new Set(best.map((m) => m.project))]);
  }
  const exact = projects.filter((p) => p.name === key);
  return toMatch(exact.length ? exact : projects.filter((p) => sameName(p.name, key)));
}

function toMatch(projects: Project[]): ProjectMatch {
  if (projects.length === 0) return { kind: "none" };
  if (projects.length === 1) return { kind: "one", project: projects[0]! };
  return { kind: "many", projects };
}

export function sameFile(a: FileAddress | null, b: FileAddress | null): boolean {
  return a?.folderId === b?.folderId && a?.relPath === b?.relPath;
}

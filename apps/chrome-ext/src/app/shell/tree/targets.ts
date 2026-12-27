import type { LibraryFile, LibraryFolder } from "../../store";
import type { TreePlace, TreeTarget } from "../../host/treeFiles";
import { folderKey } from "./treeState";

/** What a tree key stands for: a file by its id, or "folderId/path" for a folder. */
export function targetOf(key: string, files: Record<string, LibraryFile>, folders: Record<string, LibraryFolder>): TreeTarget | null {
  const file = files[key];
  if (file?.folderId) return { kind: "file", folderId: file.folderId, path: file.path };
  for (const id in folders) if (key === id || key.startsWith(`${id}/`)) return { kind: "folder", folderId: id, path: key.slice(id.length + 1) };
  return null;
}

/** The key of a target, as the tree has it. */
export function keyOf(target: TreeTarget, files: Record<string, LibraryFile>): string | null {
  if (target.kind === "folder") return folderKey(target.folderId, target.path);
  for (const id in files) if (files[id]!.folderId === target.folderId && files[id]!.path === target.path) return id;
  return null;
}

/** The folder a target is in, or is: where something new or pasted goes. */
export function placeOf(target: TreeTarget): TreePlace {
  if (target.kind === "folder") return { folderId: target.folderId, dir: target.path };
  return { folderId: target.folderId, dir: target.path.split("/").slice(0, -1).join("/") };
}

/** The rows a menu or key acts on: the selection when the row is in it, else the row alone. */
export function rowsFor(key: string, selected: ReadonlySet<string>): string[] {
  return selected.has(key) ? [key, ...[...selected].filter((k) => k !== key)] : [key];
}

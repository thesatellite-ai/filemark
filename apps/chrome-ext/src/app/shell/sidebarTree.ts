/**
 * The file tree of one sidebar folder, kept between changes on disk: a file
 * that comes or goes is put in its place or taken out, instead of sorting
 * every path again. A file that only changed leaves the tree as it is.
 */

export type TreeNode = FolderNode | { kind: "file"; name: string; path: string; id: string };
type FolderNode = { kind: "folder"; name: string; path: string; children: TreeNode[] };

/** One line of the tree as drawn: folders whose parents are open, and files. */
export interface TreeLine {
  /** Unique in the sidebar: the file id, or the folder id and path. */
  key: string;
  kind: "folder" | "file";
  name: string;
  /** Path in the folder, "/" separated. */
  path: string;
  depth: number;
  /** For files. */
  id?: string;
}

/** A file as the tree needs it. */
export interface TreeFile {
  id: string;
  path: string;
}

// Case-insensitive, numbers by value ("2" before "10"), as Finder does.
const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
// Names equal to byName ("a.md", "A.md") still get one fixed order.
const exact = new Intl.Collator();

function compare(a: TreeNode, b: TreeNode, foldersFirst: boolean): number {
  if (foldersFirst && a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return byName.compare(a.name, b.name) || exact.compare(a.name, b.name);
}

/** Where `node` goes in a sorted list. */
function place(list: TreeNode[], node: TreeNode, foldersFirst: boolean): number {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (compare(list[mid]!, node, foldersFirst) < 0) low = mid + 1;
    else high = mid;
  }
  return low;
}

/** Above this many changes at once, building again is quicker. */
const REBUILD_AT = 500;

export class FolderTree {
  root: TreeNode[] = [];
  /** Goes up with each change, so what is drawn from the tree knows. */
  version = 0;
  private paths = new Map<string, string>();
  /** Every folder node by its path. */
  private folders = new Map<string, FolderNode>();
  /** Folders that show even with nothing in them. */
  private kept = new Set<string>();

  constructor(readonly foldersFirst: boolean) {}

  /** Brings the tree in line with the folder's files. `dirs`: folders that
   *  show even when nothing in them does (a new empty folder). */
  update(files: readonly TreeFile[], dirs: readonly string[] = []): void {
    const now = new Map(files.map((f) => [f.id, f.path]));
    const gone = [...this.paths].filter(([id]) => !now.has(id));
    const added = files.filter((f) => !this.paths.has(f.id));
    const keptChanged = dirs.length !== this.kept.size || dirs.some((d) => !this.kept.has(d));
    if (gone.length === 0 && added.length === 0 && !keptChanged) return;
    if (keptChanged) this.kept = new Set(dirs);
    if (keptChanged || this.paths.size === 0 || gone.length + added.length > REBUILD_AT) this.build(files);
    else {
      for (const [id, path] of gone) this.remove(id, path);
      for (const f of added) this.insert(f, true);
    }
    this.paths = now;
    this.version++;
  }

  private build(files: readonly TreeFile[]): void {
    this.root = [];
    this.folders.clear();
    for (const f of files) this.insert(f, false);
    for (const dir of this.kept) this.folderAt(dir.split("/"), false);
    const sort = (list: TreeNode[]): void => {
      list.sort((a, b) => compare(a, b, this.foldersFirst));
      for (const n of list) if (n.kind === "folder") sort(n.children);
    };
    sort(this.root);
  }

  /** `sorted` keeps each list in order; while building they are sorted once at the end. */
  private insert({ id, path }: TreeFile, sorted: boolean): void {
    const parts = path.split("/");
    this.add(this.folderAt(parts.slice(0, -1), sorted), { kind: "file", name: parts.at(-1)!, path, id }, sorted);
  }

  /** The children of the folder at `parts`, made with its parents when missing. */
  private folderAt(parts: string[], sorted: boolean): TreeNode[] {
    let list = this.root;
    for (let i = 0; i < parts.length; i++) {
      if (!parts[i]) continue;
      const dir = parts.slice(0, i + 1).join("/");
      let folder = this.folders.get(dir);
      if (!folder) {
        folder = { kind: "folder", name: parts[i]!, path: dir, children: [] };
        this.folders.set(dir, folder);
        this.add(list, folder, sorted);
      }
      list = folder.children;
    }
    return list;
  }

  private add(list: TreeNode[], node: TreeNode, sorted: boolean): void {
    if (sorted) list.splice(place(list, node, this.foldersFirst), 0, node);
    else list.push(node);
  }

  /** Folders left empty go too. */
  private remove(id: string, path: string): void {
    const dirs = path.split("/").slice(0, -1);
    const chain = dirs.map((_, i) => this.folders.get(dirs.slice(0, i + 1).join("/")));
    const listOf = (depth: number): TreeNode[] | undefined => (depth === 0 ? this.root : chain[depth - 1]?.children);
    const files = listOf(chain.length);
    const at = files?.findIndex((n) => n.kind === "file" && n.id === id) ?? -1;
    if (at === -1) return;
    files!.splice(at, 1);
    for (let depth = chain.length; depth > 0 && chain[depth - 1]!.children.length === 0 && !this.kept.has(chain[depth - 1]!.path); depth--) {
      const empty = chain[depth - 1]!;
      const parent = listOf(depth - 1)!;
      parent.splice(parent.indexOf(empty), 1);
      this.folders.delete(empty.path);
    }
  }
}

/** The lines to draw: everything under a closed folder is left out. */
export function visibleLines(folderId: string, root: TreeNode[], collapsed: Record<string, boolean>): TreeLine[] {
  const out: TreeLine[] = [];
  const walk = (list: TreeNode[], depth: number): void => {
    for (const node of list) {
      if (node.kind === "file") {
        out.push({ key: node.id, kind: "file", name: node.name, path: node.path, depth, id: node.id });
        continue;
      }
      out.push({ key: `${folderId}/${node.path}`, kind: "folder", name: node.name, path: node.path, depth });
      if (!collapsed[node.path]) walk(node.children, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

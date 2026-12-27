import type { FileResult, LineResult } from "../../../shared/requests/find";

/** The rows of the search results, as a list of files or as a tree of folders. */
export type Row =
  | { kind: "project"; id: string; name: string; here: boolean; files: number; full: boolean }
  | { kind: "folder"; id: string; name: string; path: string; depth: number; count: number }
  /** `parents`: the folder rows it is inside, outermost first. */
  | { kind: "file"; id: string; result: FileResult; count: number; depth: number; parents: string[] }
  | { kind: "line"; id: string; index: number; hit: LineResult; depth: number };

interface Group {
  id: string;
  name: string;
  here: boolean;
  files: [string, FileResult][];
}

interface Dir {
  dirs: Map<string, Dir>;
  files: { id: string; result: FileResult }[];
}

const NAMES = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
const lastPart = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const countOf = (result: FileResult): number => result.lines.reduce((n, l) => n + l.count, 0);
const countIn = (dir: Dir): number => [...dir.dirs.values()].reduce((n, d) => n + countIn(d), 0) + dir.files.reduce((n, f) => n + countOf(f.result), 0);

/** The results grouped by project, in the order the projects first came. */
function byProject(results: Map<string, FileResult>): Group[] {
  const groups = new Map<string, Group>();
  for (const entry of results) {
    const p = entry[1].project ?? { id: "", name: "", here: true };
    const group = groups.get(p.id) ?? { ...p, files: [] };
    group.files.push(entry);
    groups.set(p.id, group);
  }
  return [...groups.values()];
}

function dirsOf(files: Group["files"]): Dir {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const [id, result] of files) {
    let at = root;
    for (const part of result.path.split("/").slice(0, -1)) {
      const next: Dir = at.dirs.get(part) ?? { dirs: new Map(), files: [] };
      at.dirs.set(part, next);
      at = next;
    }
    at.files.push({ id, result });
  }
  return root;
}

export interface RowOptions {
  tree: boolean;
  collapsed: ReadonlySet<string>;
  /** Projects with more results than are shown. */
  full: ReadonlySet<string>;
}

export function resultRows(results: Map<string, FileResult>, { tree, collapsed, full }: RowOptions): Row[] {
  const out: Row[] = [];
  const addFile = (id: string, result: FileResult, parents: string[]): void => {
    const depth = parents.length;
    out.push({ kind: "file", id, result, count: countOf(result), depth, parents });
    if (!collapsed.has(id)) result.lines.forEach((hit, index) => out.push({ kind: "line", id, index, hit, depth }));
  };
  /** Folders first, then files, each by name. */
  const addDir = (dir: Dir, project: string, path: string, parents: string[]): void => {
    for (const [first, child] of [...dir.dirs].sort(([a], [b]) => NAMES.compare(a, b))) {
      let name = first;
      let inner = child;
      // A folder that holds only one folder shares its row: "docs/plans".
      while (!inner.files.length && inner.dirs.size === 1) {
        const [[part, next]] = [...inner.dirs] as [[string, Dir]];
        name += `/${part}`;
        inner = next;
      }
      const whole = path ? `${path}/${name}` : name;
      const id = `folder:${project}\n${whole}`;
      out.push({ kind: "folder", id, name, path: whole, depth: parents.length, count: countIn(inner) });
      if (!collapsed.has(id)) addDir(inner, project, whole, [...parents, id]);
    }
    for (const { id, result } of [...dir.files].sort((a, b) => NAMES.compare(lastPart(a.result.path), lastPart(b.result.path)))) addFile(id, result, parents);
  };
  for (const group of byProject(results)) {
    if (group.id) out.push({ kind: "project", id: group.id, name: group.name, here: group.here, files: group.files.length, full: full.has(group.id) });
    if (tree) addDir(dirsOf(group.files), group.id, "", []);
    else for (const [id, result] of group.files) addFile(id, result, []);
  }
  return out;
}

const NONE: ReadonlySet<string> = new Set();

/** Every row, nothing folded. */
export const allRows = (results: Map<string, FileResult>, tree: boolean): Row[] => resultRows(results, { tree, collapsed: NONE, full: NONE });

/** What "Fold all" folds: every file, and in a tree every folder. */
export const foldable = (results: Map<string, FileResult>, tree: boolean): string[] => allRows(results, tree).flatMap((r) => (r.kind === "file" || r.kind === "folder" ? [r.id] : []));

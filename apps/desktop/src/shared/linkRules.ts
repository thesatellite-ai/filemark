import type { FileAddress, OpenTarget } from "./contract";
import { holds } from "./onlyFiles";
import { foldName, nfc } from "./sameText";

/**
 * Where a link in a document goes. One set of rules for the window (clicks,
 * broken links, "Linked from") and the main process (the command line, and
 * every path outside the window's folders). Pure: no disk, no Node, no DOM.
 *
 * The window resolves what its own folders hold. Everything else becomes an
 * "ask" with the absolute paths to try, and main answers it from the disk.
 */

/** How a `[[Name]]` link is written in the page. */
export const WIKILINK_SCHEME = "wikilink:";
export const wikilinkHref = (target: string): string => WIKILINK_SCHEME + encodeURIComponent(target);

/** What a folder link opens, in this order, with any capitals. */
export const INDEX_NAMES = ["readme.md", "index.md", "readme.mdx", "index.mdx", "readme.markdown", "index.markdown"];
const DOCUMENT_ENDINGS = [".md", ".mdx", ".markdown"];

export type ParsedLink =
  | { kind: "web"; url: string }
  /** Another scheme (javascript:, data:, blob:…). Never followed. */
  | { kind: "ignore" }
  /** A place in the same document. */
  | { kind: "here"; target: OpenTarget }
  /** As written: relative, "/from/the/top", "~/x", or absolute from file://. */
  | { kind: "path"; path: string; target: OpenTarget }
  | { kind: "wiki"; name: string; target: OpenTarget };

export function parseLink(href: string): ParsedLink {
  const text = href.trim();
  if (text.startsWith(WIKILINK_SCHEME)) {
    const inner = decode(text.slice(WIKILINK_SCHEME.length));
    const at = inner.indexOf("#");
    const name = (at < 0 ? inner : inner.slice(0, at)).trim();
    const heading = at < 0 ? "" : inner.slice(at + 1).trim();
    const target = heading ? { heading } : {};
    return name ? { kind: "wiki", name, target } : { kind: "here", target };
  }
  if (/^(https?|mailto):/i.test(text)) return { kind: "web", url: text };
  let rest = text;
  if (/^file:/i.test(text)) {
    // file:///Users/x/a.md and file://localhost/…; another host is not on this Mac.
    const m = /^file:\/\/(localhost)?(\/[^?#]*)?([^#]*)(#.*)?$/i.exec(text);
    if (!m || !m[2]) return { kind: "ignore" };
    rest = m[2] + (m[4] ?? "");
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/?#]*\.[^:/?#]*:\d+(?:$|[#?])/.test(text)) {
    return { kind: "ignore" };
  }
  const hashAt = rest.indexOf("#");
  const hash = hashAt < 0 ? "" : rest.slice(hashAt + 1);
  let path = decode((hashAt < 0 ? rest : rest.slice(0, hashAt)).split("?")[0]!);
  if (path.includes("\0")) return { kind: "ignore" };
  let target: OpenTarget = {};
  const lineMark = /^L(\d+)(?:-L?\d+)?$/.exec(hash);
  if (lineMark) target = { line: Number(lineMark[1]) };
  else if (hash) target = { heading: decode(hash) };
  const lineSuffix = /^(.*\.[^/:]*):(\d+)$/.exec(path);
  if (lineSuffix && target.line === undefined) {
    path = lineSuffix[1]!;
    target = { ...target, line: Number(lineSuffix[2]) };
  }
  if (!path) return { kind: "here", target };
  return { kind: "path", path, target };
}

/** A file:// address typed on the command line, as a path that keeps its
 *  #heading; anything else as it is. */
export function fromFileUrl(arg: string): string {
  const m = /^file:\/\/(?:localhost)?(\/[^?#]*)[^#]*(#.*)?$/i.exec(arg.trim());
  return m ? decode(m[1]!) + (m[2] ?? "") : arg;
}

/** Undecodable text stays as written; it then finds nothing and shows as broken. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** "/a/./b/../c" -> "/a/c". Absolute paths only; ".." stops at the top. */
export function cleanPath(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return `/${out.join("/")}`;
}

const parentOf = (path: string): string => path.slice(0, path.lastIndexOf("/")) || "/";

/** Where a document is, for links that start from it. */
export interface LinkSource {
  /** Absolute path of the document. */
  path: string;
  /** Its folder, which "/docs/x.md" starts from. */
  root: string;
  /** Null in a window, which does not know it: "~/x" then stays as it is,
   *  and main, which looks it up, puts the home folder in. */
  home: string | null;
}

/** The places a path link can mean, best first, each absolute and clean.
 *  "/x" is first from the top of the folder, then from the top of the disk. */
export function linkBases(path: string, from: LinkSource): string[] {
  if (path === "~" || path.startsWith("~/")) return [from.home === null ? path : cleanPath(from.home + path.slice(1))];
  if (path.startsWith("/")) return [...new Set([cleanPath(from.root + path), cleanPath(path)])];
  return [cleanPath(`${parentOf(from.path)}/${path}`)];
}

/** `./guide` means guide.md the way doc sites write it; a name with an ending is only itself. */
export function fileTries(base: string): string[] {
  const name = base.slice(base.lastIndexOf("/") + 1);
  return name.includes(".") ? [base] : [base, ...DOCUMENT_ENDINGS.map((e) => base + e)];
}

export interface LinkFolder {
  id: string;
  path: string;
  only?: string[];
}

/** The folder and relative path of an absolute path, deepest folder first.
 *  "" is the folder itself. A folder that has only some files in the project
 *  counts for those alone. Lexical: main checks real paths itself. */
export function addressIn(folders: readonly LinkFolder[], path: string): FileAddress | null {
  let best: FileAddress | null = null;
  let depth = -1;
  for (const folder of folders) {
    const root = cleanPath(folder.path);
    const relPath = path === root ? "" : path.startsWith(root === "/" ? "/" : `${root}/`) ? path.slice(root === "/" ? 1 : root.length + 1) : null;
    if (relPath !== null && holds(folder, relPath) && root.length > depth) {
      best = { folderId: folder.id, relPath };
      depth = root.length;
    }
  }
  return best;
}

/** Where a document's picture is: also in a folder that has only some files in
 *  the project, so a document added by itself still shows its pictures. */
export function pictureIn(folders: readonly LinkFolder[], path: string): FileAddress | null {
  return addressIn(folders.map(({ id, path: root }) => ({ id, path: root })), path);
}

/** The index file a folder link opens, from the names of the files directly in it. */
export function indexFile(names: Iterable<string>): string | null {
  let best: string | null = null;
  let rank = INDEX_NAMES.length;
  for (const name of names) {
    const r = INDEX_NAMES.indexOf(name.toLowerCase());
    if (r >= 0 && r < rank) [best, rank] = [name, r];
  }
  return best;
}

const stem = (name: string): string => {
  const lower = name.toLowerCase();
  const ending = DOCUMENT_ENDINGS.find((e) => lower.endsWith(e));
  return ending ? lower.slice(0, -ending.length) : lower;
};
/** "My Guide" finds my-guide.md and my_guide.md too. */
const loose = (name: string): string => name.replace(/[\s_-]+/g, "-");

export type Resolution =
  | { kind: "web"; url: string }
  | { kind: "ignore" }
  | { kind: "here"; target: OpenTarget }
  /** A file this project shows. */
  | { kind: "file"; file: FileAddress; target: OpenTarget }
  /** A folder of this project without a README or index file. */
  | { kind: "folder"; file: FileAddress }
  /** A `[[Name]]` with several equally good files. */
  | { kind: "choose"; files: FileAddress[]; target: OpenTarget }
  /** Not among the project's files: main looks at these paths on disk. */
  | { kind: "ask"; paths: string[]; target: OpenTarget }
  | { kind: "missing"; looked: string };

/**
 * The files Filemark shows in one project, indexed for links. Build a new one
 * when the files change; it is cheap next to reading them.
 */
export class ProjectLinks {
  /** By folder id + path in one Unicode form: a link finds a file whatever form either is written in. */
  private readonly ids = new Map<string, FileAddress>();
  /** Folder id + directory -> the directory as named on disk, and the names of the files directly in it. */
  private readonly dirs = new Map<string, { relPath: string; names: string[] }>();
  private readonly byStem = new Map<string, FileAddress[]>();

  constructor(
    readonly folders: readonly LinkFolder[],
    files: Iterable<FileAddress>,
    readonly home: string | null,
  ) {
    for (const file of files) {
      this.ids.set(key(file), file);
      const parts = file.relPath.split("/");
      const name = parts.pop()!;
      for (let i = 0; i <= parts.length; i++) {
        const relPath = parts.slice(0, i).join("/");
        const dir = key({ folderId: file.folderId, relPath });
        if (!this.dirs.has(dir)) this.dirs.set(dir, { relPath, names: [] });
        if (i === parts.length) this.dirs.get(dir)!.names.push(name);
      }
      const s = loose(stem(nfc(name)));
      this.byStem.set(s, [...(this.byStem.get(s) ?? []), file]);
    }
  }

  has(file: FileAddress): boolean {
    return this.ids.has(key(file));
  }

  /** The file as named on disk. */
  private named(file: FileAddress): FileAddress {
    return this.ids.get(key(file)) ?? file;
  }

  pathOf(file: FileAddress): string | null {
    const folder = this.folders.find((f) => f.id === file.folderId);
    return folder ? cleanPath(`${folder.path}/${file.relPath}`) : null;
  }

  sourceOf(file: FileAddress): LinkSource | null {
    const folder = this.folders.find((f) => f.id === file.folderId);
    return folder ? { path: cleanPath(`${folder.path}/${file.relPath}`), root: cleanPath(folder.path), home: this.home } : null;
  }

  resolve(href: string, from: FileAddress): Resolution {
    const link = parseLink(href);
    switch (link.kind) {
      case "web":
      case "ignore":
      case "here":
        return link;
      case "wiki":
        return this.wiki(link.name, link.target, from);
      case "path": {
        const source = this.sourceOf(from);
        if (!source) return { kind: "missing", looked: link.path };
        return this.paths(linkBases(link.path, source), link.target);
      }
    }
  }

  /** The first of these places that this project shows, else an "ask". */
  paths(bases: string[], target: OpenTarget): Resolution {
    for (const base of bases) {
      for (const tried of fileTries(base)) {
        const file = addressIn(this.folders, tried);
        if (file && this.has(file)) return { kind: "file", file: this.named(file), target };
      }
      const dir = addressIn(this.folders, base);
      const found = dir && this.dirs.get(key(dir));
      if (dir && found) {
        const index = indexFile(found.names);
        if (index) return { kind: "file", file: { folderId: dir.folderId, relPath: join(found.relPath, index) }, target };
        return { kind: "folder", file: { folderId: dir.folderId, relPath: found.relPath } };
      }
    }
    return { kind: "ask", paths: bases, target };
  }

  /** Same directory first, then the same folder, then the whole project. */
  private wiki(name: string, target: OpenTarget, from: FileAddress): Resolution {
    const wanted = foldName(name.replace(/^\/+/, ""));
    const slash = wanted.lastIndexOf("/");
    const dirPart = slash < 0 ? "" : wanted.slice(0, slash);
    const namePart = wanted.slice(slash + 1);
    const hasEnding = /\.[^./]+$/.test(namePart);
    const fromDir = from.relPath.slice(0, Math.max(0, from.relPath.lastIndexOf("/")));
    const found = (this.byStem.get(loose(stem(namePart))) ?? []).filter((f) => {
      const lower = foldName(f.relPath);
      const fileName = lower.slice(lower.lastIndexOf("/") + 1);
      if (hasEnding && fileName !== namePart) return false;
      if (!hasEnding && fileName.includes(".") && !DOCUMENT_ENDINGS.some((e) => fileName.endsWith(e))) return false;
      const fileDir = lower.slice(0, Math.max(0, lower.lastIndexOf("/")));
      return !dirPart || fileDir === dirPart || fileDir.endsWith(`/${dirPart}`);
    });
    const tier = (f: FileAddress): number => {
      if (f.folderId !== from.folderId) return 2;
      return f.relPath.slice(0, Math.max(0, f.relPath.lastIndexOf("/"))) === fromDir ? 0 : 1;
    };
    const best = Math.min(...found.map(tier));
    const files = found.filter((f) => tier(f) === best);
    if (files.length === 0) return { kind: "missing", looked: `[[${name}]]` };
    if (files.length === 1) return { kind: "file", file: files[0]!, target };
    return { kind: "choose", files: files.sort((a, b) => a.relPath.localeCompare(b.relPath)), target };
  }
}

const key = (file: FileAddress): string => `${file.folderId}:${nfc(file.relPath)}`;
const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);

/** What main found on disk for an "ask". */
export type PathAnswer =
  /** A file Filemark can show. `project` is null when no project has it. */
  | { kind: "file"; path: string; project: { id: string; name: string } | null; file: FileAddress | null }
  /** A folder without a README or index file. */
  | { kind: "folder"; path: string; project: { id: string; name: string } | null; file: FileAddress | null }
  /** There, but not something Filemark shows: it can only be shown in Finder. */
  | { kind: "other"; path: string }
  | { kind: "missing"; looked: string };

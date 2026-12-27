import { existsSync, realpathSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { extractLinks, type FoundLink } from "../../../../packages/mdx-viewer/src/fileLinks";
import type { FileAddress, Project } from "../shared/contract";
import { addressIn, cleanPath, linkBases, parseLink, ProjectLinks, wikilinkHref } from "../shared/linkRules";
import type { LinkFileUpdate, LinkFix, LinksUpdate, PathMove } from "../shared/requests/links";
import type { CommandContext } from "./commands/handlers";
import { joinLinks, saveText, unsavedList } from "./edit/actions";
import { decodeText, exists, versionOf } from "./edit/disk";
import { UserError } from "./errors";
import { readProjectFile, walkFolder } from "./files";

/**
 * Links that follow a rename or move. The files are already in their new
 * places; each document's links are read twice, once as if nothing had moved
 * (the document at its old place, the files at theirs) and once as things are.
 * A link that found a file before and does not find the same file now is
 * rewritten in the style it had: relative stays relative, "/docs/x" stays
 * from the top, `./guide` keeps leaving out ".md", `[[Name]]` stays a wikilink.
 * Links that were broken before, or go outside the project, are left alone.
 */

const MARKDOWN = /\.(md|mdx|markdown)$/i;
const DOCUMENT_ENDING = /\.(md|mdx|markdown)$/i;

const under = (path: string, top: string): string | null => (path === top ? "" : path.startsWith(`${top}/`) ? path.slice(top.length) : null);

/** Where a path is after the moves, or was before them. */
function mover(moves: PathMove[], back: boolean): (path: string) => string {
  const pairs = moves.map((m) => (back ? { from: cleanPath(m.to), to: cleanPath(m.from) } : { from: cleanPath(m.from), to: cleanPath(m.to) }));
  return (path) => {
    for (const { from, to } of pairs) {
      const rest = under(path, from);
      if (rest !== null) return to + rest;
    }
    return path;
  };
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A path written the way the old link wrote its own: %-encoded when it was,
 *  and never with a bare space or bracket, which would end the link. */
function written(path: string, old: string): string {
  if (old.includes("%")) return path.split("/").map(encodeURIComponent).join("/");
  return path.replace(/[ ()<>]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

interface Doc {
  entry: FileAddress;
  path: string;
}

class MoveReader {
  private constructor(
    readonly project: Project,
    readonly now: ProjectLinks,
    readonly before: ProjectLinks,
    readonly docs: Doc[],
    private readonly back: (path: string) => string,
    private readonly forward: (path: string) => string,
  ) {}

  /** From the disk, every file, not a window's list, which may not have seen the move yet. */
  static async open(project: Project, moves: PathMove[]): Promise<MoveReader> {
    const files: Doc[] = [];
    for (const folder of project.folders) {
      const walk = await walkFolder(folder, true).catch(() => null);
      for (const entry of walk?.files.values() ?? []) files.push({ entry: { folderId: entry.folderId, relPath: entry.relPath }, path: cleanPath(join(folder.path, entry.relPath)) });
    }
    const back = mover(moves, true);
    const forward = mover(moves, false);
    const home = homedir();
    const now = new ProjectLinks(project.folders, files.map((f) => f.entry), home);
    // A folder with only some files in the project named them as they were then.
    const folders = project.folders.map((f) => (f.only ? { ...f, only: f.only.flatMap((rel) => under(back(cleanPath(join(f.path, rel))), cleanPath(f.path))?.slice(1) || []) } : f));
    const old = files.flatMap((f) => addressIn(folders, back(f.path)) ?? []);
    const before = new ProjectLinks(folders, old, home);
    return new MoveReader(project, now, before, files.filter((f) => MARKDOWN.test(f.path)), back, forward);
  }

  /** The changes one document's text needs. */
  fixes(doc: Doc, text: string): LinkFix[] {
    const oldAddress = addressIn(this.before.folders, this.back(doc.path));
    if (!oldAddress) return [];
    const out: LinkFix[] = [];
    const seen = new Set<string>();
    for (const found of extractLinks(text)) {
      const fix = found.kind === "wiki" ? this.wikiFix(found, doc, oldAddress) : this.pathFix(found.href, doc, oldAddress);
      if (!fix) continue;
      const key = `${found.line}\n${fix.from}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ line: found.line, ...fix });
    }
    return out;
  }

  private nowFinds(href: string, doc: Doc, path: string): boolean {
    const r = this.now.resolve(href, doc.entry);
    return (r.kind === "file" || r.kind === "folder") && this.now.pathOf(r.file) === path;
  }

  private wikiFix(found: Extract<FoundLink, { kind: "wiki" }>, doc: Doc, oldAddress: FileAddress): { from: string; to: string } | null {
    const at = found.target.indexOf("#");
    const name = (at < 0 ? found.target : found.target.slice(0, at)).trim();
    const was = this.before.resolve(wikilinkHref(name), oldAddress);
    if (was.kind !== "file") return null;
    const target = this.forward(this.before.pathOf(was.file) ?? "");
    if (this.nowFinds(wikilinkHref(name), doc, target)) return null;
    const file = addressIn(this.project.folders, target);
    if (!file) return null;
    const keepEnding = /\.[^./]+$/.test(name);
    const strip = (p: string) => (keepEnding ? p : p.replace(DOCUMENT_ENDING, ""));
    // As many folders as the old name had, then the bare name, then the whole path.
    const parts = file.relPath.split("/");
    const same = strip(parts.slice(-name.split("/").length).join("/"));
    for (const next of [same, strip(parts.at(-1)!), strip(file.relPath)]) {
      if (this.nowFinds(wikilinkHref(next), doc, target)) return { from: name, to: next };
    }
    return null;
  }

  private pathFix(href: string, doc: Doc, oldAddress: FileAddress): { from: string; to: string } | null {
    const link = parseLink(href);
    if (link.kind !== "path") return null;
    const source = this.before.sourceOf(oldAddress);
    if (!source) return null;
    const bases = linkBases(link.path, source);
    let found: { base: string; target: string; fromTop: boolean } | null = null;
    for (const [i, base] of bases.entries()) {
      const r = this.before.paths([base], {});
      if (r.kind !== "file" && r.kind !== "folder") continue;
      found = { base, target: this.before.pathOf(r.file) ?? "", fromTop: link.path.startsWith("/") && i === 0 && bases.length > 1 };
      break;
    }
    if (!found || !found.target) return null;
    const target = this.forward(found.target);
    if (this.nowFinds(href, doc, target)) return null;
    // What the old link left for the rules to add (".md", "/README.md") is left out again.
    const tail = found.target.startsWith(found.base) ? found.target.slice(found.base.length) : "";
    const base = tail && target.endsWith(tail) ? target.slice(0, -tail.length) : target;
    const raw = rawPath(href);
    const now = this.now.sourceOf(doc.entry);
    if (!now) return null;
    let path: string;
    if (/^file:/i.test(raw)) path = `file://${written(base, raw)}`;
    else if (raw.startsWith("~")) {
      const home = homedir();
      if (under(base, home) === null) return null;
      path = written(`~${base.slice(home.length)}`, raw);
    } else if (raw.startsWith("/")) {
      path = found.fromTop ? written(`/${relative(now.root, base)}`, raw) : written(base, raw);
    } else {
      const from = now.path.slice(0, now.path.lastIndexOf("/")) || "/";
      let rel = relative(from, base) || ".";
      if (raw.startsWith("./") && !rel.startsWith("..")) rel = `./${rel}`;
      if (raw.endsWith("/") && !rel.endsWith("/")) rel += "/";
      path = written(rel, raw);
    }
    const next = path + href.slice(raw.length);
    if (next === href || !this.nowFinds(next, doc, target)) return null;
    return { from: href, to: next };
  }
}

/** The path part of an href: before `#` or `?`, without a `:12` line mark. */
function rawPath(href: string): string {
  const end = href.search(/[#?]/);
  const path = end < 0 ? href : href.slice(0, end);
  const line = /^(.*\.[^/:]*):\d+$/.exec(path);
  return line ? line[1]! : path;
}

/** The text with these links changed; lines keep their endings. */
export function withFixes(text: string, fixes: LinkFix[]): string {
  const parts = text.split(/(\r?\n)/);
  for (const fix of fixes) {
    const i = (fix.line - 1) * 2;
    const line = parts[i];
    if (line !== undefined) parts[i] = replaceLink(line, fix);
  }
  return parts.join("");
}

function replaceLink(line: string, fix: LinkFix): string {
  // The same text can be an href and a wikilink name; an href is tried first.
  const wiki = new RegExp(`(\\[\\[\\s*)${escape(fix.from)}(?=\\s*(?:#|\\\\?\\||\\]\\]))`, "g");
  const href = new RegExp(`(\\]\\(\\s*<?|\\]:\\s*<?|href\\s*=\\s*["'])${escape(fix.from)}(?=$|[\\s>)"'])`, "g");
  const asHref = line.replace(href, (_, lead: string) => lead + fix.to);
  return asHref !== line ? asHref : line.replace(wiki, (_, lead: string) => lead + fix.to);
}

/** The real place of a path that may be gone: its nearest existing folder, followed through links. */
function realOf(path: string): string {
  let top = path;
  while (top !== "/" && !existsSync(top)) top = top.slice(0, top.lastIndexOf("/")) || "/";
  try {
    return cleanPath(realpathSync(top) + path.slice(top.length));
  } catch {
    return path;
  }
}

/** The path as the project's folders spell it ("/tmp/x" for "/private/tmp/x"), or null when outside them. */
function inProject(project: Project, path: string): string | null {
  for (const folder of project.folders) {
    const root = cleanPath(folder.path);
    const rest = under(path, root) ?? under(realOf(path), realOf(root));
    if (rest !== null) return root + rest;
  }
  return null;
}

/** Each project with a folder that holds a moved place, with the moves in its own spelling. */
function projectsOf(c: CommandContext, moves: PathMove[]): { project: Project; moves: PathMove[] }[] {
  return c.state.projects.flatMap((project) => {
    const own = moves.map((m) => ({ from: inProject(project, m.from), to: inProject(project, m.to) }));
    if (!own.some((m) => m.from !== null || m.to !== null)) return [];
    return [{ project, moves: own.map((m, i) => ({ from: m.from ?? moves[i]!.from, to: m.to ?? moves[i]!.to })) }];
  });
}

function checkMoves(moves: unknown): PathMove[] {
  if (!Array.isArray(moves) || moves.length === 0 || moves.length > 1000) throw new UserError("invalid", "Name one to 1000 moves.");
  return moves.map((m: unknown) => {
    const move = m as Partial<PathMove> | null;
    if (typeof move?.from !== "string" || typeof move.to !== "string" || !move.from.startsWith("/") || !move.to.startsWith("/") || `${move.from}${move.to}`.includes("\0")) {
      throw new UserError("invalid", "A move needs two absolute paths.");
    }
    return { from: cleanPath(move.from), to: cleanPath(move.to) };
  });
}

/** Unsaved text in any window for this path. */
function unsavedIn(c: CommandContext, path: string): string | null {
  for (const project of c.state.projects) {
    for (const u of unsavedList(c, project)) {
      const folder = project.folders.find((f) => f.id === u.file.folderId);
      if (folder && cleanPath(join(folder.path, u.file.relPath)) === path) return project.name;
    }
  }
  return null;
}

/**
 * The links the moves broke, in every project that has the moved places, and
 * with `write` the documents changed. Each document is read fresh when it is
 * written, and saved only over the text it was read at; one with unsaved text
 * in a window is left alone and said so.
 */
export async function updateLinks(c: CommandContext, rawMoves: unknown, write: boolean): Promise<LinksUpdate> {
  const moves = checkMoves(rawMoves);
  const files: LinkFileUpdate[] = [];
  const done = new Set<string>();
  const edits: Parameters<typeof joinLinks>[2] = [];
  const owners = projectsOf(c, moves);
  for (const { project, moves: own } of owners) {
    const reader = await MoveReader.open(project, own);
    for (const doc of reader.docs) {
      if (done.has(doc.path)) continue;
      let bytes: Buffer;
      try {
        bytes = await readProjectFile(doc.path);
      } catch {
        continue;
      }
      const decoded = decodeText(bytes);
      if ("readOnly" in decoded) continue;
      const fixes = reader.fixes(doc, decoded.text);
      if (!fixes.length) continue;
      done.add(doc.path);
      const entry: LinkFileUpdate = { path: doc.path, project: project.name, fixes, skipped: null };
      files.push(entry);
      const holder = unsavedIn(c, doc.path);
      if (holder) {
        entry.skipped = `unsaved text in the window of ${holder}`;
        continue;
      }
      if (!write) continue;
      const { mtimeMs } = await stat(doc.path);
      const text = withFixes(decoded.text, fixes);
      const answer = await saveText(c, project, { path: doc.path }, text, versionOf(bytes, mtimeMs));
      if (answer.kind !== "saved") entry.skipped = "it changed while Filemark was writing; run it again";
      else edits.push({ path: doc.path, project: project.name, was: decoded.text, now: text, fixes });
    }
  }
  // An undo of the rename or move that broke them puts them back too.
  joinLinks(owners.map((o) => o.project.id), moves, edits);
  const count = files.reduce((n, f) => n + (f.skipped ? 0 : f.fixes.length), 0);
  return { files, count, written: write };
}

/** `links update FROM TO`: after a move done outside Filemark. */
export async function updateLinksAfter(c: CommandContext, from: string, to: string, dryRun: boolean): Promise<LinksUpdate> {
  const [a, b] = [cleanPath(from), cleanPath(to)];
  if (!(await exists(b))) throw new UserError("not_found", `Nothing is at ${b}. Move the file first, then update its links.`);
  if (a !== b && (await exists(a))) throw new UserError("invalid", `${a} is still there. Move it first, then update its links.`);
  if (!projectsOf(c, [{ from: a, to: b }]).length) throw new UserError("not_found", `${b} is in no project.`);
  return updateLinks(c, [{ from: a, to: b }], !dryRun);
}

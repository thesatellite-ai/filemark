// ─────────────────────────────────────────────────────────────────────────
// Link index — host-side cross-file `[[wikilink]]` cache.
//
// Mirrors the shape of taskIndex.ts but for inbound markdown links. Lets
// `<Backlinks>` (and a future GraphView) answer "which other docs link
// here?" without re-walking the library on every render.
//
// Data flow:
//
//   Viewer loads file content → linkIndex.indexFile(id, content, name, path)
//     (idempotent via content-hash check)
//   <Backlinks> reads linkIndex.backlinksFor(currentFileId | currentName)
//
// Wikilink grammar:
//
//   [[Target]]              → links to a doc whose name OR slug equals "Target"
//   [[Target|Display text]] → same, with custom anchor text
//   [[some/path/Target]]    → not yet supported; treated as plain "Target"
//
// A host that resolves links itself (the desktop app) sets a `resolver`.
// Then every kind of link counts, and each one is matched by the file it
// really reaches instead of by name.
//
// Match strategy when answering backlinksFor:
//
//   1. By exact filename (case-insensitive, with or without .md / .mdx ext)
//   2. By slug-of-name (lowercased, dash-separated)
//
// Cross-file refs are best-effort — this is a reader, not a graph DB.
// ─────────────────────────────────────────────────────────────────────────

import { create } from "zustand";
import { extractLinks, type FoundLink } from "@filemark/mdx";

/** One link of a document that reaches a file, by the host's rules. */
export interface ResolvedLink {
  fileId: string;
  line: number;
  display: string | null;
}

/** Gives the files a document's links reach. */
export type LinkResolver = (fromFileId: string, links: FoundLink[]) => ResolvedLink[];

interface OutboundLink {
  /** Raw target as written between [[ and ]] (text portion only). */
  target: string;
  /** Display text (after `|`) or null when same as target. */
  display: string | null;
  /** 1-based line number in the file's content (frontmatter included). */
  line: number;
}

/** What the index keeps of one document. */
export interface LinkCell {
  hash: string;
  links: OutboundLink[];
  /** With a resolver: every link of the document, and the files they reach. */
  found?: FoundLink[];
  reaches?: ResolvedLink[];
  fileName: string;
  filePath: string;
  parsedAt: number;
}

interface LinkIndexState {
  index: Record<string, LinkCell>;
  resolver: LinkResolver | null;
  /** Turns on resolved links; null goes back to matching `[[Name]]` by name. */
  setResolver(resolver: LinkResolver | null): void;
  /** Resolves every document again, as when files came or went. */
  reresolve(): void;
  /** Many documents at once, in one update. Cells come from `linkCell`. */
  indexFiles(cells: Map<string, LinkCell>, removed: Iterable<string>): void;
  indexFile(
    fileId: string,
    content: string,
    fileName: string,
    filePath: string
  ): void;
  removeFile(fileId: string): void;
  clearAll(): void;
  /**
   * Inbound links for a given target. Pass either the file id (resolved
   * via the index's fileName/filePath) or the raw name/slug. Returns one
   * entry per source-file that links to the target, with the line number
   * of the first match in that file.
   */
  backlinksFor(
    targetFileId: string,
    targetName: string
  ): Array<{
    fromFileId: string;
    fromFileName: string;
    fromFilePath: string;
    line: number;
    display: string | null;
  }>;
}

export const useLinkIndex = create<LinkIndexState>((set, get) => ({
  index: {},
  resolver: null,

  setResolver(resolver) {
    set({ resolver, index: {} });
  },

  reresolve() {
    const { resolver, index } = get();
    if (!resolver) return;
    const next: Record<string, LinkCell> = {};
    for (const id in index) {
      const cell = index[id];
      next[id] = { ...cell, reaches: resolver(id, cell.found ?? []) };
    }
    set({ index: next });
  },

  indexFiles(cells, removed) {
    const { index } = get();
    let next: Record<string, LinkCell> | null = null;
    for (const [id, cell] of cells) {
      if (index[id]?.hash !== cell.hash) (next ??= { ...index })[id] = cell;
    }
    for (const id of removed) {
      if (id in (next ?? index)) delete (next ??= { ...index })[id];
    }
    if (next) set({ index: next });
  },

  indexFile(fileId, content, fileName, filePath) {
    const cell = makeCell(get().index[fileId], fileId, content, fileName, filePath, get().resolver);
    if (cell) set((s) => ({ index: { ...s.index, [fileId]: cell } }));
  },

  removeFile(fileId) {
    set((s) => {
      if (!(fileId in s.index)) return s;
      const next = { ...s.index };
      delete next[fileId];
      return { index: next };
    });
  },

  clearAll() {
    set({ index: {} });
  },

  backlinksFor(targetFileId, targetName) {
    const { index } = get();
    const targetSlug = slugify(stripExt(targetName));
    const targetExact = stripExt(targetName).toLowerCase();
    const out: Array<{
      fromFileId: string;
      fromFileName: string;
      fromFilePath: string;
      line: number;
      display: string | null;
    }> = [];
    for (const fromFileId in index) {
      if (fromFileId === targetFileId) continue;
      const cell = index[fromFileId];
      if (cell.reaches) {
        const link = cell.reaches.find((l) => l.fileId === targetFileId);
        if (link) {
          out.push({
            fromFileId,
            fromFileName: cell.fileName,
            fromFilePath: cell.filePath,
            line: link.line,
            display: link.display,
          });
        }
        continue;
      }
      for (const link of cell.links) {
        const t = link.target.trim();
        const tNorm = stripExt(t).toLowerCase();
        if (tNorm === targetExact || slugify(t) === targetSlug) {
          out.push({
            fromFileId,
            fromFileName: cell.fileName,
            fromFilePath: cell.filePath,
            line: link.line,
            display: link.display,
          });
          break; // one row per source-file — list view shows one card per source
        }
      }
    }
    return out;
  },
}));

/** A document's cell, made with the present resolver. Apart from the store,
 *  so a host reading many files can make each one as it arrives. */
export function linkCell(fileId: string, content: string, fileName: string, filePath: string): LinkCell {
  return makeCell(undefined, fileId, content, fileName, filePath, useLinkIndex.getState().resolver)!;
}

/** A new cell, or null when the text is the same as before. */
function makeCell(
  prev: LinkCell | undefined,
  fileId: string,
  content: string,
  fileName: string,
  filePath: string,
  resolver: LinkResolver | null
): LinkCell | null {
  const hash = fnv1a(content);
  if (prev && prev.hash === hash) return null;
  const base = { hash, fileName, filePath, parsedAt: Date.now() };
  if (!resolver) return { ...base, links: parseWikilinks(content) };
  const found = extractLinks(content);
  return { ...base, links: [], found, reaches: resolver(fileId, found) };
}

// ─────────────────────────────────────────────────────────────────────────
// Wikilink parser — fast forward scan, ignores fenced code blocks so a
// `\`\`\` doc with [[bracketed]] inside gets skipped.
// ─────────────────────────────────────────────────────────────────────────

function parseWikilinks(content: string): OutboundLink[] {
  const lines = content.split(/\r?\n/);
  const out: OutboundLink[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const re = /\[\[([^\]\n|]+)(?:\|([^\]\n]+))?\]\]/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line)) !== null) {
      const target = m[1].trim();
      const display = m[2]?.trim() || null;
      if (target.length > 0) out.push({ target, display, line: i + 1 });
    }
  }
  return out;
}

function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

function stripExt(name: string): string {
  return name.replace(/\.(md|mdx|markdown)$/i, "");
}

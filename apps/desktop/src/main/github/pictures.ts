import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { isPicture } from "../../shared/pictures";

/**
 * The pictures a folder's documents use, by reading their markdown: a docs
 * folder often keeps its pictures next to it, outside the part that is fetched.
 */

const DOCUMENT = /\.(?:md|mdx|markdown)$/i;
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_PICTURES = 500;

/** Paths in the repository, for documents at `docs` (also paths in it). */
export async function picturesOf(root: string, docs: string[]): Promise<string[]> {
  const found = new Set<string>();
  for (const doc of docs) {
    if (!DOCUMENT.test(doc) || found.size >= MAX_PICTURES) continue;
    const path = join(root, doc);
    const size = (await stat(path).catch(() => null))?.size ?? Infinity;
    if (size > MAX_DOCUMENT_BYTES) continue;
    for (const src of sourcesIn(await readFile(path, "utf8").catch(() => ""))) {
      const at = inRepository(src, doc);
      if (at && isPicture(at)) found.add(at);
    }
  }
  return [...found].slice(0, MAX_PICTURES);
}

const PATTERNS = [
  // ![text](<path> "title"), also inside a link
  /!\[[^\]]*\]\(\s*(?:<([^<>\n]+)>|([^\s()<>]+(?:\([^\s()]*\)[^\s()]*)*))/g,
  // [name]: path
  /^ {0,3}\[[^\]\n]+\]:\s*(?:<([^<>\n]+)>|(\S+))/gm,
  // <img src="path">, <source srcset>, <video poster>, <Lightbox src>
  /\b(?:src|poster)\s*=\s*(?:"([^"\n]+)"|'([^'\n]+)')/gi,
];
const SRCSET = /\bsrcset\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;

export function sourcesIn(text: string): string[] {
  const out: string[] = [];
  for (const pattern of PATTERNS) for (const m of text.matchAll(pattern)) out.push((m[1] ?? m[2])!);
  for (const m of text.matchAll(SRCSET)) for (const part of (m[1] ?? m[2])!.split(",")) out.push(part.trim().split(/\s+/)[0]!);
  return out;
}

/** "/x" starts at the top of the repository, as on GitHub. Null when it leaves it. */
export function inRepository(src: string, doc: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//") || src.startsWith("#")) return null;
  let path: string;
  try {
    path = decodeURIComponent(src.replace(/[?#].*$/, "").replaceAll("&amp;", "&"));
  } catch {
    return null;
  }
  const parts = path.startsWith("/") ? [] : doc.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  const at = parts.join("/");
  // eslint-disable-next-line no-control-regex
  return at === "" || /[\u0000-\u001f]/.test(at) || parts.some((p) => p.toLowerCase() === ".git") ? null : at;
}

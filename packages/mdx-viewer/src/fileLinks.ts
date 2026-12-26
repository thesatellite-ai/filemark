/**
 * Links between files, for hosts that follow them themselves (the desktop app).
 *
 * Nothing here runs unless the host passes `fileLinks` to the viewer, so the
 * Chrome extension and VS Code render exactly as before. This file imports
 * only a type: the desktop app's main process reads documents with the same rules.
 */

import type { FileLinks } from "@filemark/core";

/** `[[target]]` or `[[target|label]]`. `|` may be written `\|`, as table cells need. */
const WIKILINK = /\[\[([^[\]\n]+?)\]\]/g;

export interface Wikilink {
  /** "docs/Guide#Setup": the name, and the heading after `#`. */
  target: string;
  /** Text after `|`, or null. */
  label: string | null;
}

export function splitWikilink(inner: string): Wikilink | null {
  const [target = "", label] = inner.split(/\\?\|/, 2);
  const clean = target.replace(/\\$/, "").trim();
  if (!clean) return null;
  return { target: clean, label: label?.trim() || null };
}

/** One link found in a document's text. */
export type FoundLink =
  | { kind: "wiki"; target: string; label: string | null; line: number }
  | { kind: "url"; href: string; label: string; line: number };

/**
 * Every link to somewhere in a markdown document: `[[…]]`, `[text](href)`,
 * reference definitions and `<a href>`. Images, code blocks, inline code and
 * the frontmatter are left out. Lines count from 1 in the text as given.
 */
export function extractLinks(source: string): FoundLink[] {
  const lines = source.split(/\r?\n/);
  const out: FoundLink[] = [];
  let fence: string | null = null;
  let start = 0;
  if (/^---\s*$/.test(lines[0] ?? "")) {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i]!;
    const opener = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fence !== null) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length && raw.trim() === opener) fence = null;
      continue;
    }
    if (opener) {
      fence = opener;
      continue;
    }
    const line = withoutCode(raw);
    const n = i + 1;
    for (const m of line.matchAll(WIKILINK)) {
      const link = splitWikilink(m[1]!);
      if (link) out.push({ kind: "wiki", ...link, line: n });
    }
    for (const m of line.matchAll(/(!?)\[((?:[^[\]]|\[[^\]]*\])*)\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) {
      if (m[1]) continue; // an image
      const href = m[3]!.replace(/^<|>$/g, "");
      if (href) out.push({ kind: "url", href, label: m[2]!, line: n });
    }
    const definition = /^\s{0,3}\[[^\]]+\]:\s*<?([^\s>]+)>?/.exec(line);
    if (definition && !line.trimStart().startsWith("[^")) out.push({ kind: "url", href: definition[1]!, label: "", line: n });
    for (const m of line.matchAll(/<a\s[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const href = m[1] ?? m[2] ?? "";
      if (href) out.push({ kind: "url", href, label: "", line: n });
    }
  }
  return out;
}

// ── Headings a link can point at ────────────────────────────────────────

/** A heading id the way rehype-slug (github-slugger) makes it: lower case,
 *  everything but letters, digits, marks, `_`, `-` and spaces dropped, spaces
 *  to `-`. */
export function headingSlug(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
}

/** The text a heading shows, from its markdown, in the ways it may be read:
 *  `_` can be emphasis or part of a name, `:smile:` can become an emoji. */
function headingTexts(markdown: string): string[] {
  const text = markdown
    .replace(/\s+#+\s*$/, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[\[([^[\]]+?)\]\]/g, (_, inner: string) => {
      const link = splitWikilink(inner);
      return link ? (link.label ?? link.target) : "";
    })
    .replace(/\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replace(/[*`~]/g, "")
    .trim();
  const variants = [text, text.replace(/(^|[^\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}])/gu, "$1"), text.replace(/_/g, "")];
  return [...variants, ...variants.map((v) => v.replace(/:[\w+-]+:/g, ""))];
}

/** A place in a document that a `#heading` link can name. */
export interface Anchor {
  /** Line of the heading or anchor, from 1 in the text as given. */
  line: number;
  /** 1 to 6 for a heading; 0 for an `id=` or `name=` anchor. */
  level: number;
  /** The ids it may have (see headingIds). */
  ids: string[];
}

/**
 * The headings of a document with the ids the viewer gives them (with -1, -2
 * for repeats, like rehype-slug), and each `id="…"` or `name="…"` written in
 * it. Code blocks and the frontmatter are left out. Generous on purpose: a
 * link that works must never be marked broken.
 */
export function documentAnchors(source: string): Anchor[] {
  const out: Anchor[] = [];
  const seen = new Map<string, number>();
  const add = (markdown: string, line: number, level: number): void => {
    // Each reading counts its own repeats: the viewer has one of them.
    const ids = headingTexts(markdown).map((text, i) => {
      const slug = headingSlug(text);
      const n = seen.get(`${i}:${slug}`);
      seen.set(`${i}:${slug}`, (n ?? -1) + 1);
      return n === undefined ? slug : `${slug}-${n + 1}`;
    });
    out.push({ line, level, ids: [...new Set(ids)] });
  };
  const lines = source.split(/\r?\n/);
  let fence: string | null = null;
  let start = 0;
  if (/^---\s*$/.test(lines[0] ?? "")) {
    const end = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i]!;
    const opener = /^\s{0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fence !== null) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length && raw.trim() === opener) fence = null;
      continue;
    }
    if (opener) {
      fence = opener;
      continue;
    }
    const atx = /^\s{0,3}(#{1,6})(?:\s+(.*))?$/.exec(raw);
    if (atx) add(atx[2] ?? "", i + 1, atx[1]!.length);
    else {
      const setext = /^\s{0,3}(=+|-+)\s*$/.exec(raw);
      if (setext && i - 1 >= start && (lines[i - 1] ?? "").trim()) add(lines[i - 1]!.trim(), i, setext[1]![0] === "=" ? 1 : 2);
    }
    const line = withoutCode(raw);
    for (const m of line.matchAll(/<h([1-6])[^>]*>(.*?)<\/h[1-6]>/gi)) add(m[2]!, i + 1, Number(m[1]));
    for (const m of line.matchAll(/\b(?:id|name)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) out.push({ line: i + 1, level: 0, ids: [m[1] ?? m[2] ?? ""] });
  }
  return out;
}

/** Every id a link into this document can name (see documentAnchors). */
export function headingIds(source: string): Set<string> {
  return new Set(documentAnchors(source).flatMap((a) => a.ids));
}

/** True when a link's `#heading` names one of these ids. Matched as written,
 *  in lower case and as a slug, the ways the viewer finds a heading. */
export function hasHeading(ids: Set<string>, heading: string): boolean {
  return ids.has(heading) || ids.has(heading.toLowerCase()) || ids.has(headingSlug(heading.trim()));
}

/** Inline code spans blanked out, so their text is never read as a link. */
function withoutCode(line: string): string {
  return line.replace(/(`+)(?:(?!\1)[\s\S])*?\1/g, (span) => " ".repeat(span.length));
}

/** With `fileLinks` the viewer keeps hrefs the default rules would drop:
 *  `file://` links, wikilinks, and `guide.md:12`, which looks like a scheme. */
export function keepsFileUrl(url: string): boolean {
  return /^file:/i.test(url) || /^[^:/?#]*\.[^:/?#]*:\d+(?:$|[#?])/.test(url);
}

interface MdNode {
  type: string;
  value?: string;
  url?: string;
  children?: MdNode[];
  position?: unknown;
  data?: { hProperties?: Record<string, unknown> };
}

/** Marks the links the plugin made (`data-wikilink` in the page), so the url
 *  check lets their href through. */
export const WIKILINK_PROPERTY = "dataWikilink";

/**
 * remark plugin: `[[Name]]` in text becomes a link. Text only: code, inline
 * code, math and the text of other links are other node types and stay as
 * they are.
 */
export function remarkWikilinks(options: FileLinks) {
  return (tree: MdNode): void => {
    const walk = (node: MdNode): void => {
      const children = node.children;
      if (!children || node.type === "link" || node.type === "linkReference") return;
      for (let i = 0; i < children.length; i++) {
        const child = children[i]!;
        if (child.type !== "text") {
          walk(child);
          continue;
        }
        const parts = splitText(child.value ?? "", options);
        if (parts) {
          children.splice(i, 1, ...parts);
          i += parts.length - 1;
        }
      }
    };
    walk(tree);
  };
}

function splitText(text: string, options: FileLinks): MdNode[] | null {
  const parts: MdNode[] = [];
  let at = 0;
  for (const m of text.matchAll(WIKILINK)) {
    const link = splitWikilink(m[1]!);
    if (!link) continue;
    if (m.index > at) parts.push({ type: "text", value: text.slice(at, m.index) });
    parts.push({
      type: "link",
      url: options.wikilinkHref(link.target),
      children: [{ type: "text", value: link.label ?? link.target }],
      data: { hProperties: { [WIKILINK_PROPERTY]: link.target } },
    });
    at = m.index + m[0].length;
  }
  if (parts.length === 0) return null;
  if (at < text.length) parts.push({ type: "text", value: text.slice(at) });
  return parts;
}

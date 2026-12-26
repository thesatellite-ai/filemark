import { frontmatterLineOffset } from "@filemark/mdx";
import { fileExt } from "./fs";
import type { LibraryFile } from "./store";

/** A heading's slug, the way rehype-slug builds ids closely enough to match. */
function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^#+\s*/, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/**
 * The rendered element for a source line or heading, or null when it is not
 * in the DOM (yet). A line wins: two headings can have the same text. `line` counts from 1 in the file as it is on disk; the
 * rendered `data-line` marks count from the end of the frontmatter.
 */
export function findSourceElement(
  root: ParentNode,
  at: { line?: number; heading?: string },
  content: string,
): HTMLElement | null {
  if (at.heading && at.line === undefined) {
    const want = slug(at.heading);
    for (const h of root.querySelectorAll<HTMLElement>(
      "h1,h2,h3,h4,h5,h6",
    )) {
      if (h.id === want || slug(h.textContent ?? "") === want) return h;
    }
    return null;
  }
  if (at.line === undefined) return null;

  // Raw view: one span per source line.
  const rawLines = root.querySelectorAll<HTMLElement>("[data-fv-raw] .line");
  if (rawLines.length > 0) {
    return rawLines[Math.min(at.line, rawLines.length) - 1] ?? null;
  }

  // Rendered view: the smallest block that holds the line, else the last block
  // that starts before it (blank lines, or blocks that carry no mark).
  const line = Math.max(1, at.line - frontmatterLineOffset(content));
  let holds: { el: HTMLElement; span: number } | null = null;
  let before: { el: HTMLElement; start: number } | null = null;
  let first: HTMLElement | null = null;
  for (const el of root.querySelectorAll<HTMLElement>("[data-line]")) {
    first ??= el;
    const start = Number(el.dataset.line);
    const end = Number(el.dataset.lineEnd ?? start);
    if (start <= line && line <= end && (!holds || end - start <= holds.span)) {
      holds = { el, span: end - start };
    }
    if (start <= line && (!before || start >= before.start)) {
      before = { el, start };
    }
  }
  return holds?.el ?? before?.el ?? first;
}

/**
 * Turn a relative link inside `from` into a library file. Links stay inside
 * the folder; a leading "/" means the folder's root. Returns null when the
 * library has no such file.
 */
export function resolveFileLink(
  href: string,
  from: Pick<LibraryFile, "folderId" | "path">,
  files: Record<string, LibraryFile>,
): { file: LibraryFile; heading?: string } | null {
  if (!from.folderId) return null;
  const [target = "", hash] = href.split("#", 2);
  let path: string;
  let heading: string | undefined;
  try {
    path = decodeURIComponent(target.split("?")[0] ?? "");
    heading = hash ? decodeURIComponent(hash) : undefined;
  } catch {
    return null;
  }
  const parts = path.startsWith("/") ? [] : from.path.split("/").slice(0, -1);
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else parts.push(part);
  }
  const rel = parts.join("/");
  // `./guide` and `./guide/` are how doc sites link to guide.md and its index.
  const tries = fileExt(rel)
    ? [rel]
    : [rel, `${rel}.md`, `${rel}.mdx`, `${rel}/README.md`, `${rel}/index.md`];
  for (const t of tries) {
    const file = files[`${from.folderId}:${t}`];
    if (file) return { file, ...(heading && { heading }) };
  }
  return null;
}

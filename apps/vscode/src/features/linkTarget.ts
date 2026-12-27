// Pure helpers for links clicked in the preview, split out so they can be
// tested without the vscode API.

/** A link to a file: its path (decoded, no `?query`) and its `#fragment`. */
export interface LinkTarget {
  path: string;
  fragment: string;
}

const safeDecode = (text: string): string => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

/** Splits `docs/My%20plan.md#next-steps` into a path and a fragment. */
export function splitLink(href: string): LinkTarget {
  const hash = href.indexOf("#");
  const beforeHash = hash < 0 ? href : href.slice(0, hash);
  const fragment = hash < 0 ? "" : safeDecode(href.slice(hash + 1));
  const query = beforeHash.indexOf("?");
  return { path: safeDecode(query < 0 ? beforeHash : beforeHash.slice(0, query)), fragment };
}

/** GitHub's heading id: lower case, no punctuation, spaces become dashes. */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

const HEADING_RE = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^ {0,3}(```|~~~)/;

/**
 * The 0-based line of the heading a fragment names, or null. Repeated
 * headings get `-1`, `-2`… as on GitHub; headings inside code blocks don't count.
 */
export function headingLine(lines: readonly string[], fragment: string): number | null {
  const wanted = fragment.toLowerCase();
  if (!wanted) return null;
  const seen = new Map<string, number>();
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const fenceMatch = FENCE_RE.exec(lines[i]);
    if (fenceMatch) {
      if (fence === null) fence = fenceMatch[1];
      else if (fence === fenceMatch[1]) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const match = HEADING_RE.exec(lines[i]);
    if (!match) continue;
    const base = headingSlug(match[1]);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    if ((count ? `${base}-${count}` : base) === wanted) return i;
  }
  return null;
}

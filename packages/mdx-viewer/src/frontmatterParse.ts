// Pure YAML-frontmatter helpers, split out of MDXViewer so they can be reused
// (chrome-ext notes, the VS Code host's line mapping) and unit tested without
// importing the React viewer. No DOM, no React.

import { parse as parseYaml } from "yaml";

// Leading `---\n … \n---\n` block. `\r?` tolerates CRLF; the trailing `\n?`
// tolerates a file that ends immediately after the closing fence.
const FRONT_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

/**
 * Split a document into its parsed frontmatter object and the remaining body.
 * Browser-friendly (uses the pure-JS `yaml` package, no Node). Frontmatter is
 * accepted ONLY when the leading fence parses to a YAML object; on no-match or
 * any parse failure the whole input is returned as `body` (frontData `{}`), so a
 * stray `---` never eats content.
 */
export function extractFrontmatter(content: string): {
  frontData: Record<string, unknown>;
  body: string;
} {
  const match = FRONT_RE.exec(content);
  if (!match) return { frontData: {}, body: content };
  const yamlSrc = match[1];
  try {
    const data = parseYaml(yamlSrc);
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return {
        frontData: data as Record<string, unknown>,
        body: content.slice(match[0].length),
      };
    }
  } catch {
    /* fall through — treat as body */
  }
  return { frontData: {}, body: content };
}

/**
 * Number of leading lines {@link MDXViewer} strips as frontmatter before
 * parsing. The rendered `data-line` anchors (from remarkSourceLine) are relative
 * to the post-frontmatter body, so a host mapping anchors back to original file
 * lines must ADD this offset (and subtract it going the other way). Returns 0
 * when there's no frontmatter — and by delegating to {@link extractFrontmatter}
 * it honours the exact same accept/reject decision (invalid YAML → body, 0), so
 * the render strip and the line math can never drift.
 */
export function frontmatterLineOffset(content: string): number {
  const { body } = extractFrontmatter(content);
  if (body === content) return 0;
  const removed = content.slice(0, content.length - body.length);
  let lines = 0;
  for (let i = 0; i < removed.length; i++) {
    if (removed[i] === "\n") lines++;
  }
  return lines;
}

/**
 * Why a block that is meant as frontmatter is not read as such, with its line
 * in the file, or null. A `---` line that only divides the page is no fault:
 * the line after it must look like `name: value`.
 */
export function frontmatterFault(content: string): { line: number; message: string } | null {
  if (!/^---\r?\n\s*[A-Za-z_][\w-]*:(\s|$)/.test(content)) return null;
  const match = FRONT_RE.exec(content);
  if (!match) return { line: 1, message: "The frontmatter has no closing ---" };
  try {
    const data = parseYaml(match[1]);
    if (data && typeof data === "object" && !Array.isArray(data)) return null;
    return { line: 1, message: "The frontmatter is not a list of names and values" };
  } catch (err) {
    const at = (err as { linePos?: { line: number }[] }).linePos?.[0]?.line ?? 0;
    const why = (err instanceof Error ? err.message : String(err)).split("\n")[0]!.replace(/ at line \d+, column \d+:?$/, "");
    return { line: at + 1, message: `The frontmatter can't be read: ${why}` };
  }
}

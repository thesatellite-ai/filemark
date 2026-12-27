// The desktop app guides, read from docs/guides/*.md at build time so the repo
// keeps one source: the same files the app shows under Help › Guides. The order
// and the one-line descriptions come from the table in docs/guides/README.md; a
// guide missing from that table still gets a page, at the end of the list.

const RAW = import.meta.glob("../../../../docs/guides/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const REPO_BLOB = "https://github.com/thesatellite-ai/filemark/blob/main";

export interface Guide {
  /** File name without `.md`, also the last part of the page URL. */
  slug: string;
  title: string;
  /** The "What for" line from the guides README. */
  blurb: string;
  /** The markdown without its first `# Title` line. */
  body: string;
}

const files = new Map<string, string>();
for (const [path, text] of Object.entries(RAW)) {
  const name = path.split("/").pop()!;
  files.set(name.replace(/\.md$/, ""), text);
}

/** Splits `# Title\n…` into the title and the rest. */
function splitTitle(text: string, fallback: string): { title: string; body: string } {
  const m = /^#\s+(.+)\n/.exec(text);
  if (!m) return { title: fallback, body: text };
  return { title: m[1].trim(), body: text.slice(m[0].length).replace(/^\n+/, "") };
}

/** Rows of the README table: `| [Name](./file.md) | what for |`. */
function readmeRows(): { slug: string; blurb: string }[] {
  const readme = files.get("README") ?? "";
  const rows: { slug: string; blurb: string }[] = [];
  for (const line of readme.split("\n")) {
    const m = /^\|\s*\[[^\]]+\]\(\.\/([\w-]+)\.md\)\s*\|\s*(.+?)\s*\|\s*$/.exec(line);
    if (m) rows.push({ slug: m[1], blurb: m[2] });
  }
  return rows;
}

function build(): Guide[] {
  const rows = readmeRows();
  const order = rows.map((r) => r.slug).filter((s) => files.has(s));
  const rest = [...files.keys()].filter((s) => s !== "README" && !order.includes(s)).sort();
  return [...order, ...rest].map((slug) => {
    const { title, body } = splitTitle(files.get(slug)!, slug);
    const blurb = rows.find((r) => r.slug === slug)?.blurb ?? "";
    return { slug, title, blurb, body };
  });
}

export const GUIDES: Guide[] = build();


export function guideBySlug(slug: string): Guide | undefined {
  return GUIDES.find((g) => g.slug === slug);
}

/**
 * Turns the links of a guide into links that work on the site: `./links.md#x`
 * becomes the page of that guide, any other file in the repo (such as
 * `../../README.md`) becomes its page on GitHub. Links that start with a
 * scheme, `/` or `#` stay as they are. `base` is the site's base path.
 */
export function rewriteGuideLinks(markdown: string, base: string): string {
  const root = base.replace(/\/$/, "");
  return markdown.replace(/\]\(([^)\s]+)\)/g, (whole, href: string) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("/") || href.startsWith("#")) {
      return whole;
    }
    const [path, hash] = href.split("#") as [string, string | undefined];
    const tail = hash ? `#${hash}` : "";
    const guide = /^(?:\.\/)?([\w-]+)\.md$/.exec(path);
    if (guide) {
      if (guide[1] === "README") return `](${root}/docs/guides${tail})`;
      return `](${root}/docs/guides/${guide[1]}${tail})`;
    }
    // Resolve against docs/guides/ and point at the file on GitHub.
    const parts = ["docs", "guides"];
    for (const seg of path.split("/")) {
      if (seg === "..") parts.pop();
      else if (seg && seg !== ".") parts.push(seg);
    }
    return `](${REPO_BLOB}/${parts.join("/")}${tail})`;
  });
}

export interface Heading {
  line: number;
  /** 1 for "#", up to 6. */
  level: number;
  text: string;
}

/** Markdown headings (`#` style and underlined), skipping code blocks and front matter. */
export function findHeadings(text: string): Heading[] {
  const lines = text.split(/\r?\n/);
  const out: Heading[] = [];
  let fence: string | null = null;
  let start = 0;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const line = lines[i]!;
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark) {
      const run = mark[1]!;
      if (fence === null) fence = run;
      else if (run[0] === fence[0] && run.length >= fence.length && !mark[2]!.trim()) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const atx = /^ {0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/.exec(line);
    if (atx) out.push({ line: i + 1, level: atx[1]!.length, text: plain(atx[2]!) });
    else if (i > start && /^ {0,3}(=+|-{2,})\s*$/.test(line) && /^\s{0,3}[^\s>|#*-]/.test(lines[i - 1]!)) {
      out.push({ line: i, level: line.trim()[0] === "=" ? 1 : 2, text: plain(lines[i - 1]!) });
    }
  }
  return out;
}

const plain = (s: string): string =>
  s.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/<[^>]+>/g, "").replace(/[*_`~]/g, "").trim();

const slug = (s: string): string =>
  s.toLowerCase().replace(/^#/, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");

/** By text or by link name ("build-order"), in any letter case. */
export function matchHeading(headings: Heading[], wanted: string): Heading | undefined {
  const key = slug(wanted);
  return headings.find((h) => h.text.toLowerCase() === wanted.toLowerCase()) ?? headings.find((h) => key !== "" && slug(h.text) === key);
}

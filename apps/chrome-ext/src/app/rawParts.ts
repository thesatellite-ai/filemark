/*
 * The raw view of a big file: its whole text stays in the page as plain text,
 * cut into parts of whole lines, so the browser lays out and draws only the
 * parts on screen (`content-visibility: auto`) while find, select and copy see
 * all of it. Why: packages/mdx-viewer/BIG_FILES.md, "The raw view".
 *
 * Here: how the text is cut, and which line is where on the page.
 */

/** From here on the raw view is drawn in parts. Smaller files keep one block with all colours in it. */
export const RAW_PARTS_FROM_CHARS = 100_000;
/** A part ends at the first good place after this many lines… */
const GOOD_LINES = 100;
/** …and at the latest here. About five screens. */
const MAX_LINES = 200;
/** A part of long lines ends here, whole lines only. */
const MAX_CHARS = 16_000;
/** A line longer than this is a part of its own, cut into pieces, without colours. */
export const LONG_LINE_CHARS = 16_000;
/** The size of such a piece: laid out in a few milliseconds. */
const PIECE_CHARS = 8_000;

export interface RawPart {
  /** Its first line in the file, from 1. */
  line: number;
  /** How many lines it has. */
  lines: number;
  /** Its text, with the line break at its end (the file's last part has none). */
  text: string;
  /** Its longest line, in characters: how wide it is before it is drawn. */
  cols: number;
  /** What the colours need to know from before the part: the code fence or the JSON brackets it starts in. */
  before: string;
  /** Its one line is too long to be laid out at once: draw it in these pieces. */
  pieces: string[] | null;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** Follows Markdown code fences line by line; `open` is the opening line of the fence it is in. */
function fences(): { line(text: string): void; open: string } {
  let mark = "";
  return {
    open: "",
    line(text) {
      const c = text.trimStart()[0];
      if (c !== "`" && c !== "~") return;
      const at = FENCE.exec(text);
      if (!at) return;
      if (!mark) {
        // A backtick fence has no backtick after its marks (then it is inline code).
        if (at[1]![0] === "`" && at[2]!.includes("`")) return;
        mark = at[1]!;
        this.open = text;
      } else if (at[1]!.startsWith(mark) && !at[2]!.trim()) {
        mark = "";
        this.open = "";
      }
    },
  };
}

/** Follows JSON brackets; `before` is a short text that leaves a reader inside the same ones. */
function brackets(): { line(text: string): void; before(): string } {
  const open: string[] = [];
  return {
    line(text) {
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (c === '"') {
          // To the string's end; a backslash hides the next character.
          for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
        } else if (c === "{" || c === "[") open.push(c);
        else if (c === "}" || c === "]") open.pop();
        else if (c === "/" && text[i + 1] === "/") return;
      }
    },
    before: () => open.map((c, i) => (c === "{" && i < open.length - 1 ? '{"":' : c)).join(""),
  };
}

/** Cuts a file's text (line breaks as \n, none at its end) into parts. `lang` as the highlighter names it. */
export function splitRaw(text: string, lang: string): RawPart[] {
  const parts: RawPart[] = [];
  const fence = lang === "markdown" ? fences() : null;
  const json = lang === "json" || lang === "jsonc" ? brackets() : null;
  const before = (): string => (fence ? fence.open && `${fence.open}\n` : (json?.before() ?? ""));

  let start = 0;
  let first = 1;
  let lines = 0;
  let cols = 0;
  let context = "";
  let blank = false;
  const cut = (end: number, pieces: string[] | null = null): void => {
    if (lines === 0) return;
    parts.push({ line: first, lines, text: text.slice(start, end), cols, before: context, pieces });
    first += lines;
    start = end;
    lines = 0;
    cols = 0;
    context = before();
  };

  for (let at = 0; at <= text.length; ) {
    const nl = text.indexOf("\n", at);
    const lineEnd = nl < 0 ? text.length : nl;
    const next = nl < 0 ? text.length + 1 : nl + 1;
    const length = lineEnd - at;
    if (length > LONG_LINE_CHARS) {
      cut(at);
      lines = 1;
      cols = length;
      // Its brackets count for what follows; a fence is never this long.
      json?.line(text.slice(at, lineEnd));
      const end = Math.min(next, text.length);
      cut(end, pieces(text.slice(at, end)));
      at = next;
      blank = false;
      continue;
    }
    const line = text.slice(at, lineEnd);
    // A good place: after an empty line, at a line that starts something new,
    // not inside a fence. There a part needs nothing from before it.
    const good = blank && length > 0 && !/^[\s})\]]/.test(line) && !fence?.open;
    if (lines >= MAX_LINES || (lines > 0 && next - start > MAX_CHARS) || (lines >= GOOD_LINES && good)) cut(at);
    fence?.line(line);
    json?.line(line);
    lines++;
    cols = Math.max(cols, length);
    blank = line.trim() === "";
    at = next;
  }
  cut(text.length);
  return parts;
}

/** A long line's pieces, cut after a space or comma where there is one near, never inside a character. */
function pieces(line: string): string[] {
  const out: string[] = [];
  for (let at = 0; at < line.length; ) {
    let end = Math.min(at + PIECE_CHARS, line.length);
    // A piece with only the line break would be drawn as a line of its own.
    if (line.length - end <= 1) end = line.length;
    if (end < line.length) {
      // Looked for in the last characters only: a search of the line itself
      // would go back to its start each time there is none.
      const tail = line.slice(end - 200, end);
      const near = Math.max(tail.lastIndexOf(" "), tail.lastIndexOf(","));
      if (near >= 0) end += near + 1 - tail.length;
      const c = line.charCodeAt(end - 1);
      if (c >= 0xd800 && c <= 0xdbff) end--;
    }
    out.push(line.slice(at, end));
    at = end;
  }
  return out;
}

/** How many rows a part takes when lines wrap at `cols` characters: a guess until it is drawn. */
export function wrappedRows(part: RawPart, cols: number): number {
  if (part.pieces) return part.pieces.reduce((n, p) => n + Math.ceil(p.length / cols), 0);
  if (part.cols <= cols) return part.lines;
  let rows = 0;
  for (const line of part.text.replace(/\n$/, "").split("\n")) rows += Math.max(1, Math.ceil(line.length / cols));
  return rows;
}

/** On each part's element: its first line. */
export const RAW_PART_ATTR = "data-fv-raw-part";

const firstLineOf = (el: Element): number => Number(el.getAttribute(RAW_PART_ATTR));

/** The parts of the raw view in `root`; none when it is drawn as one block. */
export function rawPartsIn(root: ParentNode): NodeListOf<HTMLElement> {
  return root.querySelectorAll<HTMLElement>(`[data-fv-raw] [${RAW_PART_ATTR}]`);
}

/** The first index in 0..n-1 where `yes` holds (it holds for all after it), or n. */
function firstWhere(n: number, yes: (i: number) => boolean): number {
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (yes(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/** The part that holds a line (the last one for a line past the end). */
export function rawPartOf(parts: ArrayLike<HTMLElement>, line: number): HTMLElement | null {
  return parts[Math.max(0, firstWhere(parts.length, (i) => firstLineOf(parts[i]!) > line) - 1)] ?? null;
}

/** Where each line of a part's text starts. */
function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf("\n"); i >= 0 && i + 1 < text.length; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

/** One line of a part, as a place on the page. A line past the part's end is its last one. */
export function rawLineRange(part: HTMLElement, line: number): Range {
  const range = document.createRange();
  const text = part.firstChild;
  // A long line is a part of its own.
  if (!(text instanceof Text)) {
    range.selectNodeContents(part);
    return range;
  }
  const starts = lineStarts(text.data);
  const at = Math.min(Math.max(0, line - firstLineOf(part)), starts.length - 1);
  range.setStart(text, starts[at]!);
  // With its line break: an empty line has a place too.
  range.setEnd(text, starts[at + 1] ?? text.length);
  return range;
}

/** The line drawn at height y. */
export function rawPartsLineAt(parts: ArrayLike<HTMLElement>, y: number): number | null {
  const at = firstWhere(parts.length, (i) => parts[i]!.getBoundingClientRect().bottom > y);
  const part = parts[Math.min(at, parts.length - 1)];
  if (!part) return null;
  const first = firstLineOf(part);
  const text = part.firstChild;
  if (!(text instanceof Text)) return first;
  const lines = lineStarts(text.data).length;
  const inside = firstWhere(lines, (i) => rawLineRange(part, first + i).getBoundingClientRect().bottom > y);
  return first + Math.min(inside, lines - 1);
}

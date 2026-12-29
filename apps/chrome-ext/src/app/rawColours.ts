import type { ColourRuns, RunStyle } from "@filemark/mdx";

/*
 * Colours over plain text, without an element per word: the browser's custom
 * highlights paint them (`::highlight()`). One highlight per colour, shared by
 * every raw view in the window. Why: packages/mdx-viewer/BIG_FILES.md, "The
 * raw view".
 */

/** Below the marks of find in page, a jump and the notes, which use 0 and up. */
const PRIORITY = -1;
/** A highlight can't change the font's weight; the letters drawn twice, this far apart, look close to bold. */
const BOLD_SHIFT = "0.4px";

/** Whether this browser can paint them. If not, the text stays plain. */
export const canPaint = (): boolean => typeof CSS !== "undefined" && "highlights" in CSS && typeof Highlight === "function";

const made = new Map<string, Highlight>();
let sheet: CSSStyleSheet | null = null;

function highlightFor(style: RunStyle): Highlight {
  const key = `${style.color}:${style.bold}:${style.underline}`;
  let mark = made.get(key);
  if (mark) return mark;
  const name = `fv-raw-${made.size}`;
  mark = new Highlight();
  mark.priority = PRIORITY;
  made.set(key, mark);
  if (!sheet) {
    sheet = new CSSStyleSheet();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }
  const bold = style.bold ? `text-shadow: ${BOLD_SHIFT} 0 ${style.color};` : "";
  const line = style.underline ? "text-decoration: underline;" : "";
  sheet.insertRule(`::highlight(${name}) { color: ${style.color}; ${bold} ${line} }`);
  CSS.highlights.set(name, mark);
  return mark;
}

/**
 * Paints a part's text. `skip` is how many characters the coloured code has
 * before the part's own (RawPart.before). Returns what takes the paint away.
 */
export function paint(text: Text, colours: ColourRuns, skip: number): () => void {
  const painted: [Highlight, StaticRange][] = [];
  const marks = colours.styles.map(highlightFor);
  const { runs } = colours;
  for (let i = 0; i < runs.length; i += 3) {
    const start = Math.max(0, runs[i]! - skip);
    const end = Math.min(text.length, runs[i + 1]! - skip);
    if (end <= start) continue;
    const range = new StaticRange({ startContainer: text, startOffset: start, endContainer: text, endOffset: end });
    const mark = marks[runs[i + 2]!]!;
    mark.add(range);
    painted.push([mark, range]);
  }
  return () => {
    for (const [mark, range] of painted) mark.delete(range);
  };
}

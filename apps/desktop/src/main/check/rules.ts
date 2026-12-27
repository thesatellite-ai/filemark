import { frontmatterFault, frontmatterLineOffset } from "../../../../../packages/mdx-viewer/src/frontmatterParse";
import { COMPONENTS } from "../../shared/components";
import { nearest } from "../../shared/nearest";
import type { CheckRule } from "../../shared/requests/review";

/**
 * What the text of one document can tell by itself. Each rule stands for
 * something the viewer really shows wrong; what only looks odd is no problem.
 */

export interface Fault {
  /** From 1, in the file. */
  line: number;
  rule: CheckRule;
  message: string;
}

export interface TextCheck {
  faults: Fault[];
  /** `line`: the first line of the diagram's own text. */
  diagrams: { line: number; source: string }[];
  pictures: { line: number; src: string }[];
  /** For each line: links on it are really there, not in a comment or a sample. */
  live: boolean[];
}

const KNOWN = new Map(COMPONENTS.map((name) => [name.toLowerCase(), name]));
/** Written in capitals now and then, and drawn by the browser. */
const HTML = new Set(
  "a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption center cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure font footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ins kbd label legend li link main map mark math menu meta meter nav noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search section select slot small source span strike strong style sub summary sup svg g path rect circle ellipse line polygon polyline text tspan defs use symbol table tbody td template textarea tfoot th thead time title tr track tt u ul var video wbr".split(" "),
);
/** HTML's own tags that HTML lets you leave open: those with no end and those
 *  whose end may be left out. Inside an <svg>, its shapes. */
const MAY_STAY_OPEN = new Set(
  "area base br col embed hr img input link meta param source track wbr li p dt dd option optgroup tr td th thead tbody tfoot colgroup caption rb rt rtc rp html head body g path rect circle ellipse line polygon polyline text tspan defs use symbol".split(" "),
);
/** Plain boxes: left open, they change what a reader sees only with something
 *  on them, such as align, style or class. */
const BOXES = new Set("div span section article aside header footer main nav figure figcaption label".split(" "));
/** Tags whose `src` is read from the project. */
const WITH_SRC = new Set(["img", "chart", "kanban", "datagrid", "heatmap", "treemap", "annotatedimage", "lightbox"]);
/** Components whose content is data or other components, never markdown text. */
const DATA = new Set(["heatmap", "treemap", "filetree", "chart", "kanban", "datagrid", "sparkline"]);

const blank = (s: string): string => s.replace(/[^\n]/g, " ");
const isBlank = (line: string | undefined): boolean => line === undefined || /^[\s>]*$/.test(line);

const FENCE = /^((?:[ \t]*(?:>|[-*+][ \t]|\d+[.)][ \t]))*[ \t]*)(`{3,}|~{3,})(.*)$/;

/** Blanks out code, comments and formulas, line by line, so no rule reads them. */
function mask(lines: readonly string[], from: number, faults: Fault[], diagrams: TextCheck["diagrams"]): string[] {
  const out = lines.map((l, i) => (i < from ? blank(l) : l));
  let inList = false;
  for (let i = from; i < lines.length; i++) {
    const line = lines[i]!;
    const open = FENCE.exec(line);
    if (open && !(open[2]![0] === "`" && open[3]!.includes("`"))) {
      const quoted = open[1]!.includes(">");
      const indent = open[1]!.length;
      let end = i + 1;
      let closed = false;
      for (; end < lines.length; end++) {
        if (quoted && !/^\s*>/.test(lines[end]!)) {
          closed = true;
          end--;
          break;
        }
        const close = lines[end]!.replace(/^[\s>]*/, "").trimEnd();
        if (close.length >= open[2]!.length && close[0] === open[2]![0] && close === close[0]!.repeat(close.length)) {
          closed = true;
          break;
        }
      }
      if (!closed) faults.push({ line: i + 1, rule: "code", message: `This code block is never closed, so everything after it is shown as code. Add a line with ${open[2]}` });
      else if (/^\s*mermaid\b/i.test(open[3]!)) {
        const source = lines.slice(i + 1, quoted ? end + (/^[\s>]*[`~]{3,}\s*$/.test(lines[end]!) ? 0 : 1) : end).map((l) => (quoted ? l.replace(/^\s*>\s?/, "") : l.slice(Math.min(indent, l.length - l.trimStart().length))));
        diagrams.push({ line: i + 2, source: source.join("\n") });
      }
      for (let k = i; k <= Math.min(end, lines.length - 1); k++) out[k] = blank(lines[k]!);
      i = end;
      continue;
    }
    if (/^\s*(?:[-*+]|\d+[.)])\s/.test(line)) inList = true;
    else if (/^\S/.test(line) && isBlank(lines[i - 1])) inList = false;
    // Four spaces after an empty line, outside a list: code.
    if (!inList && /^(?: {4}|\t)/.test(line) && (isBlank(lines[i - 1]) || out[i - 1] !== lines[i - 1])) out[i] = blank(line);
  }
  return out
    .join("\n")
    // `\r` stays out of the way: the lines were split without it.
    .replace(/<!--[\s\S]*?(?:-->|$)/g, blank)
    .replace(/<(pre|script|style|textarea|code)\b[\s\S]*?<\/\1\s*>/gi, blank)
    .replace(/(?<![\\`])(`+)(?!`)(?:[^\n]|\n(?!\s*\n))*?(?<!`)\1(?!`)/g, blank)
    .replace(/\$\$[\s\S]*?\$\$/g, blank)
    .split("\n");
}

interface Tag {
  name: string;
  /** As the viewer knows it, or null. */
  known: string | null;
  close: boolean;
  self: boolean;
  attrs: string;
  /** Index of its first and last line, from 0. */
  at: number;
  end: number;
  /** Nothing but quote marks, list marks and spaces stand before it on its line. */
  starts: boolean;
  /** Nothing stands after it on its line. */
  ends: boolean;
}

/** `List<Item>` in a text is no tag, so an opening one never follows a letter. */
const TAG = /(?<!\\)(?:(?<!\w)|(?=<\/))<(\/?)([A-Za-z][A-Za-z0-9]*)((?=[\s/>])(?:"[^"]*"|'[^']*'|[^"'<>])*?)(\/?)>/g;

function tagsOf(lines: readonly string[]): Tag[] {
  const text = lines.join("\n");
  const starts: number[] = [0];
  for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) starts.push(i + 1);
  let row = 0;
  const lineAt = (offset: number): number => {
    while (row + 1 < starts.length && starts[row + 1]! <= offset) row++;
    return row;
  };
  const out: Tag[] = [];
  for (const m of text.matchAll(TAG)) {
    // An empty line ends a tag's paragraph, so this was never one tag.
    if (/\n[\s>]*\n/.test(m[0])) continue;
    const at = lineAt(m.index);
    const last = m.index + m[0].length;
    const end = at + (m[0].match(/\n/g)?.length ?? 0);
    out.push({
      name: m[2]!,
      known: /^[A-Z]/.test(m[2]!) ? (KNOWN.get(m[2]!.toLowerCase()) ?? null) : null,
      close: m[1] === "/",
      self: m[4] === "/",
      attrs: m[3]!,
      at,
      end,
      starts: /^(?:\s|>|[-*+]\s|\d+[.)]\s)*$/.test(text.slice(starts[at]!, m.index)),
      ends: /^[ \t]*(?:\n|$)/.test(text.slice(last)),
    });
  }
  return out;
}

const MARKDOWN = /^\s*(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>\s|\|.*\||`{3,}|~{3,})|\*\*[^\s*][^*]*\*\*|(?<!`)`[^`]+`|\[[^\]]+\]\([^)\s]+\)/;

function tagFaults(raw: readonly string[], lines: readonly string[], tags: readonly Tag[]): Fault[] {
  const out: Fault[] = [];
  const add = (line: number, message: string): void => void out.push({ line: line + 1, rule: "block", message });
  // A name the file brings in itself is meant for another program.
  const brought = new Set<string>();
  for (const l of lines) for (const m of /^(?:import|export)\s/.test(l) ? l.matchAll(/[A-Z]\w*/g) : []) brought.add(m[0]);
  const closed = new Set(tags.filter((t) => t.close).map((t) => t.name));
  const told = new Set<string>();
  const open: Tag[] = [];

  for (const tag of tags) {
    if (!tag.known) {
      const unknown = /^[A-Z][a-zA-Z0-9]*$/.test(tag.name) && !HTML.has(tag.name.toLowerCase()) && !brought.has(tag.name) && !told.has(tag.name);
      if (!unknown || tag.close || !tag.starts) continue;
      const near = nearest(tag.name, COMPONENTS, 1)[0];
      // `<Name>` alone is often a place to fill in.
      if (!near && !tag.self && !closed.has(tag.name)) continue;
      told.add(tag.name);
      add(tag.at, `<${tag.name}> is not a component Filemark knows, so only its content is shown.${near ? ` Did you mean <${near}>?` : ""}`);
      continue;
    }
    if (tag.close) {
      const at = open.map((o) => o.known).lastIndexOf(tag.known);
      if (at < 0) {
        add(tag.at, `</${tag.name}> closes nothing: no <${tag.name}> is open here.`);
        continue;
      }
      for (const inner of open.splice(at + 1)) notClosed(inner);
      aroundClose(open.pop()!, tag);
      continue;
    }
    if (tag.self) continue;
    open.push(tag);
  }
  open.forEach(notClosed);
  // HTML's own tags, each name on its own: an open one that no end tag closes
  // takes in the rest of the page (a <details> folds it away, an <a> makes it a link).
  const html = new Map<string, Tag[]>();
  for (const tag of tags) {
    const name = tag.name.toLowerCase();
    if (tag.known || tag.self || !HTML.has(name) || MAY_STAY_OPEN.has(name)) continue;
    const stack = html.get(name) ?? [];
    if (tag.close) stack.pop();
    else stack.push(tag);
    html.set(name, stack);
  }
  for (const [name, stack] of html) for (const tag of stack) if (!BOXES.has(name) || tag.attrs.trim()) notClosed(tag);
  out.sort((a, b) => a.line - b.line);
  return out;

  function notClosed(tag: Tag): void {
    add(tag.at, `<${tag.name}> has no closing tag, so what comes after it is taken into it. Add </${tag.name}>`);
  }

  /** The empty lines around the content of a component that spans lines. */
  function aroundClose(from: Tag, to: Tag): void {
    if (!from.starts || DATA.has(from.known!.toLowerCase())) return;
    const parted = lines.slice(from.end + 1, to.at).some(isBlank);
    const above = from.at > 0 ? raw[from.at - 1]! : "";
    if (from.end > from.at && parted && (isBlank(above) || !above.trimStart().startsWith("<"))) {
      add(from.at, `The opening tag of <${from.name}> goes over several lines, so its content is shown outside it. Put the whole tag on one line.`);
      return;
    }
    if (parted && from.ends && isBlank(lines[from.end + 1]) && isText(above) && /^[\s>]*</.test(raw[from.at]!)) {
      add(from.at, `<${from.name}> stands right under a line of text, so its content is shown outside it. Put an empty line before it.`);
      return;
    }
    if (from.ends && from.at === from.end) {
      for (let i = from.end + 1; i < to.at && !isBlank(raw[i]); i++) {
        // The next tag is another component's content.
        if (/^\s*<\/?[A-Za-z]/.test(raw[i]!)) break;
        if (!MARKDOWN.test(raw[i]!)) continue;
        add(from.at, `The text right under <${from.name}> is shown as it is written, without formatting. Put an empty line after the tag.`);
        break;
      }
    }
    if (to.starts && to.at > from.end + 1 && !isBlank(raw[to.at - 1]) && /^\s*(?:[-*+]\s|\d+[.)]\s|>)/.test(blockStart(to.at - 1)) && indentOf(raw[to.at]!) <= indentOf(blockStart(to.at - 1)) && inMarkdown(from.end, to.at)) {
      add(to.at, `</${to.name}> stands right under a list or a quote, so it does not close and takes in what follows. Put an empty line before it.`);
    }
  }

  /** The first line of the lines without a gap that end here. */
  function blockStart(i: number): string {
    while (i > 0 && !isBlank(raw[i - 1]) && !/^\s*(?:[-*+]\s|\d+[.)]\s|>)/.test(raw[i]!)) i--;
    return raw[i]!;
  }
  /** An empty line between: markdown is read there, before it is HTML as written. */
  function inMarkdown(a: number, b: number): boolean {
    for (let i = a + 1; i < b; i++) if (isBlank(raw[i])) return true;
    return false;
  }
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** A line that a tag under it would become part of. */
const isText = (line: string): boolean => !isBlank(line) && !/^\s*(?:<|#{1,6}\s|`{3,}|~{3,}|\||(?:[-*_]\s*){3,}$|=+\s*$)/.test(line);

const DELIMITER = /^\s*(?:>\s*)*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** Cells of a table row. A pipe counts also inside `code`, unless written `\|`. */
function cells(line: string): string[] {
  const row = line.replace(/^\s*(?:>\s*)*/, "").trim().replace(/\\\|/g, "  ").replace(/^\|/, "").replace(/\|$/, "");
  return row.split("|");
}

function tableFaults(raw: readonly string[], lines: readonly string[]): Fault[] {
  const out: Fault[] = [];
  for (let i = 1; i < lines.length; i++) {
    // Masked lines are blank; the text itself is read from the file, since code in a cell counts.
    if (!lines[i]!.includes("|") || !DELIMITER.test(lines[i]!) || isBlank(lines[i - 1]) || !raw[i - 1]!.includes("|")) continue;
    const head = cells(raw[i - 1]!).length;
    const rule = cells(raw[i]!).length;
    if (head !== rule) {
      out.push({ line: i + 1, rule: "table", message: `This table is not drawn: its heading has ${head} ${head === 1 ? "column" : "columns"} and the line under it ${rule}.` });
      continue;
    }
    for (i++; i < lines.length && !isBlank(raw[i]) && raw[i]!.includes("|") && !isBlank(lines[i]); i++) {
      const extra = cells(raw[i]!).slice(head);
      if (extra.some((c) => c.trim())) out.push({ line: i + 1, rule: "table", message: `This row has ${head + extra.length} cells and the table ${head} columns, so the rest is not shown. Write a | inside a cell as \\|` });
    }
  }
  return out;
}

function picturesOf(lines: readonly string[], tags: readonly Tag[]): TextCheck["pictures"] {
  const out: TextCheck["pictures"] = [];
  lines.forEach((line, i) => {
    for (const m of line.matchAll(/(?<!\\)!\[(?:[^[\]]|\[[^\]]*\])*\]\(\s*(<[^>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/g)) out.push({ line: i + 1, src: m[1]!.replace(/^<|>$/g, "") });
  });
  for (const tag of tags) {
    if (tag.close || !WITH_SRC.has(tag.name.toLowerCase())) continue;
    const m = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(tag.attrs);
    if (m) out.push({ line: tag.at + 1, src: m[1] ?? m[2] ?? "" });
  }
  return out.filter((p) => p.src.trim());
}

export function checkText(text: string): TextCheck {
  const faults: Fault[] = [];
  const front = frontmatterFault(text);
  if (front) faults.push({ ...front, rule: "frontmatter" });
  const raw = text.split(/\r?\n/);
  let from = frontmatterLineOffset(text);
  // Meant as frontmatter but not read: no rule below should read it either.
  if (front) from = Math.max(raw.indexOf("---", 1) + 1, 1);
  const diagrams: TextCheck["diagrams"] = [];
  const lines = mask(raw, from, faults, diagrams);
  const tags = tagsOf(lines);
  faults.push(...tagFaults(raw, lines, tags), ...tableFaults(raw, lines));
  return { faults, diagrams, pictures: picturesOf(lines, tags), live: lines.map((l) => l.trim() !== "") };
}

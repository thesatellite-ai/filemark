/**
 * Mermaid's own error, told to the writer of the diagram: the line in the
 * diagram as it is written, and what is wrong with it in plain words. Mermaid
 * counts lines after leaving out front matter and comments, one too many at
 * the end of a line, and names the parts of its own grammar.
 */

export interface FaultText {
  /** Line inside the diagram as written, from 1. Null when not known. */
  line: number | null;
  message: string;
}

const CANT = "This diagram can't be drawn.";
const KINDS = "flowchart TD, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, gantt or pie";
/** What a line of a diagram may be quoted with, at most. */
const QUOTED = 60;

/** The diagram as mermaid reads it, with the place of every line in what was written. */
interface Read {
  text: string;
  line: number;
}

function asRead(source: string): Read[] {
  const lines = source.split(/\r?\n/).map((text, i) => ({ text, line: i + 1 }));
  let from = lines.findIndex((l) => l.text.trim() !== "");
  if (from < 0) return [];
  if (lines[from]!.text.trim() === "---") {
    const end = lines.findIndex((l, i) => i > from && l.text.trim() === "---");
    if (end > 0) from = end + 1;
  }
  const out = lines.slice(from).filter((l) => !/^\s*%%/.test(l.text));
  const first = out.findIndex((l) => l.text.trim() !== "");
  while (out.length && out.at(-1)!.text.trim() === "") out.pop();
  return first < 0 ? [] : out.slice(first);
}

/** Mermaid changes quotes in tags before it reads them. */
const plain = (s: string): string => s.replaceAll('"', "'");
const AT_END = /^(?:NEWLINE|NL|EOF\w*|1)$/;

/** Where the reading stopped: the line, and what stands there. */
interface Stop {
  at: Read;
  /** The rest of the line from there; empty at its end. */
  rest: string;
}

/** Finds the text mermaid prints with an arrow under it. */
function stopOf(read: Read[], reported: number, text: string, got: string | undefined): Stop {
  const last = read.at(-1)!;
  const guess = read[Math.min(reported, read.length) - 1] ?? last;
  const rows = text.split("\n");
  const arrow = rows.findIndex((r) => /^-*\^$/.test(r));
  if (arrow < 1) return { at: guess, rest: guess.text.trim() };
  let shown = plain(rows[arrow - 1]!);
  let caret = rows[arrow]!.length - 1;
  if (shown.startsWith("...")) [shown, caret] = [shown.slice(3), caret - 3];
  shown = shown.replace(/\.\.\.$/, "");
  const joined = plain(read.map((l) => l.text).join(""));
  const atEnd = got !== undefined && AT_END.test(got);
  let best: Stop | null = null;
  for (let i = joined.indexOf(shown); i >= 0; i = joined.indexOf(shown, i + 1)) {
    // At the end of a line the arrow is already under the next one.
    let place = i + caret - (atEnd ? 1 : 0);
    for (const l of read) {
      if (place < l.text.length || l === last) {
        const stop = { at: l, rest: atEnd ? "" : l.text.slice(place).trim() };
        if (!best || Math.abs(l.line - guess.line) < Math.abs(best.at.line - guess.line)) best = stop;
        break;
      }
      place -= l.text.length;
    }
  }
  return best ?? { at: guess, rest: guess.text.trim() };
}

const quote = (s: string): string => `“${s.trim().length > QUOTED ? `${s.trim().slice(0, QUOTED)}…` : s.trim()}”`;

const CLOSES: Record<string, string> = { "[": "]", "(": ")", "{": "}" };

/** The first line with a bracket, quote or | that has no partner on it. */
function openOn(read: Read[]): { at: Read; open: string; close: string } | null {
  for (const at of read) {
    const quotes = at.text.split('"').length - 1;
    if (quotes % 2) return { at, open: '"', close: '"' };
    // Text in quotes may hold any bracket, and an arrow such as --) is no bracket.
    const bare = at.text.replace(/"[^"]*"/g, "").replace(/-[-.]*[)(]/g, "");
    const open: string[] = [];
    for (const ch of bare) {
      if (CLOSES[ch]) open.push(ch);
      else if (open.length && CLOSES[open.at(-1)!] === ch) open.pop();
    }
    if (open.length) return { at, open: open[0]!, close: CLOSES[open[0]!]! };
    if ((bare.split("|").length - 1) % 2) return { at, open: "|", close: "|" };
  }
  return null;
}

const OPENS_BLOCK = /^\s*(subgraph|loop|alt|opt|par|critical|break|rect|box)\b/;

/** The last block that no "end" closes. */
function blockOn(read: Read[]): { at: Read; word: string } | null {
  const open: { at: Read; word: string }[] = [];
  for (const at of read) {
    const word = OPENS_BLOCK.exec(at.text)?.[1];
    if (word) open.push({ at, word });
    else if (/^\s*end\s*$/.test(at.text)) open.pop();
  }
  return open.at(-1) ?? null;
}

export function faultOf(source: string, text: string): FaultText {
  const read = asRead(source);
  if (!read.length) return { line: null, message: "This diagram is empty." };
  if (/^No diagram type detected/.test(text)) {
    return { line: read[0]!.line, message: `${CANT} Its first line names no kind of diagram: ${quote(read[0]!.text)}. Start with one, such as ${KINDS}.` };
  }
  const at = /error on line (\d+)/i.exec(text);
  if (!at) return { line: null, message: `${CANT} ${text.split("\n")[0]!.replace(/:\s*$/, "").trim()}` };

  const wanted = /Expecting ([\s\S]*?),? got '([^']*)'/.exec(text);
  const got = wanted?.[2];
  const wants = (token: string): boolean => wanted?.[1]?.includes(`'${token}'`) ?? false;
  const stop = stopOf(read, Number(at[1]), text, got);
  const here = (message: string, line = stop.at.line): FaultText => ({ line, message: `${CANT} ${message}` });
  const atEnd = got !== undefined && AT_END.test(got);

  if (atEnd && /'(?:SQE|PE|\w*END|STRUCT_STOP|PIPE)'/.test(wanted![1]!)) {
    const open = openOn(read);
    if (open) return here(`In ${quote(open.at.text)} the ${open.open} is never closed. Add ${open.close}`, open.at.line);
  }
  if (atEnd && wants("end")) {
    const block = blockOn(read);
    if (block) return here(`${quote(block.at.text)} opens a block that is never closed. Add a line with the word end.`, block.at.line);
  }
  if (atEnd) return here(`${quote(stop.at.text)} stops too early: something is missing at its end.`);
  if (got === "end") {
    return /^\s*end\s*$/.test(stop.at.text)
      ? here("This end closes nothing: no block is open here.")
      : here(`The word end closes a block, so nothing can be called that. Write End, or put it in quotes as text: x["end"]`);
  }
  if (wants("SQE") && /^[([{]/.test(stop.rest)) {
    return here(`In ${quote(stop.at.text)} the text holds a ${stop.rest[0]}. Put the whole text in quotes: A["f(x)"]`);
  }
  if (stop.rest && stop.rest !== stop.at.text.trim()) return here(`In ${quote(stop.at.text)} this is not expected: ${quote(stop.rest)}`);
  return here(`This line can't be read: ${quote(stop.at.text)}`);
}

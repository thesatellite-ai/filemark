/**
 * Reads a long Markdown document whole, with the viewer's own plugins
 * (pipeline.ts), and splits the result into sections of whole top-level
 * blocks. The reading worker (read.worker.ts) runs it; tests run it too.
 * Splitting the read tree (not the text) keeps references, footnotes,
 * heading ids and lines exactly those of the whole document.
 */
import type { Element, Root, RootContent } from "hast";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { markdownPlugins } from "./pipeline";
import type { Heading, ReadRequest, SectionInfo } from "./readProtocol";

/** About this many characters of text per section: drawing one takes well
 *  under a frame budget of 200 ms. */
const SECTION_CHARS = 30_000;

function text(n: RootContent | Root): string {
  if (n.type === "text") return n.value;
  return "children" in n ? n.children.map((c) => text(c as RootContent)).join("") : "";
}

/** Ids of the elements in `n`, in order. */
function idsIn(n: RootContent, out: string[]): void {
  if (n.type !== "element") return;
  if (n.properties?.id != null && n.properties.id !== "") out.push(String(n.properties.id));
  for (const c of n.children) idsIn(c as RootContent, out);
}

/** Elements that flow inside a line, and parts that are not the document's
 *  text: as the desktop app's find in page reads a drawn page (pageText.ts). */
const INLINE = new Set(["a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "dfn", "em", "font", "i", "ins", "kbd", "label", "mark", "q", "s", "samp", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr", "tspan", "textPath"]);
const SKIP = new Set(["button", "input", "textarea", "select", "script", "style", "noscript", "template", "nav", "title", "desc"]);

function skipped(el: Element): boolean {
  if (SKIP.has(el.tagName)) return true;
  const p = el.properties ?? {};
  if (String(p.ariaHidden) === "true" || p.dataFvFindSkip !== undefined) return true;
  const cls = p.className;
  return Array.isArray(cls) && cls.includes("katex-mathml");
}

/**
 * The text of a section as find in page sees it once drawn: a new line at
 * each block, none inside a line of text, one at each <br>.
 */
export function findText(nodes: RootContent[]): string {
  const parts: string[] = [];
  let length = 0;
  let last: unknown = null;
  let lineBreak = false;
  const add = (t: string): void => {
    parts.push(t);
    length += t.length;
  };
  const visit = (children: RootContent[], block: unknown): void => {
    for (const c of children) {
      if (c.type === "text" || c.type === "raw") {
        if (!c.value) continue;
        if ((block !== last || lineBreak) && length > 0) add("\n");
        last = block;
        lineBreak = false;
        add(c.value);
        continue;
      }
      if (c.type !== "element") continue;
      if (c.tagName === "br") {
        lineBreak = true;
        continue;
      }
      if (skipped(c)) continue;
      visit(c.children as RootContent[], INLINE.has(c.tagName) ? block : c);
    }
  };
  visit(nodes, {});
  return parts.join("");
}

/** Heading elements anywhere in `n`, in order. */
function headings(n: RootContent, out: Element[]): void {
  if (n.type !== "element") return;
  if (/^h[1-6]$/.test(n.tagName)) out.push(n);
  for (const c of n.children) headings(c as RootContent, out);
}

/** Marks on the parts of a split list: every part but the last has
 *  LIST_CUT, every part but the first LIST_CONT. The style sheet drops the
 *  space between two parts, so they look like one list. */
export const LIST_CUT = "dataFvListCut";
export const LIST_CONT = "dataFvListCont";

/** A list longer than a section is split between its items, each part a list
 *  of the same kind; a numbered part starts at its first item's number. The
 *  items are kept as read, so tight or loose spacing stays as it was. */
function splitList(n: RootContent, sectionChars: number): RootContent[] {
  if (n.type !== "element" || (n.tagName !== "ul" && n.tagName !== "ol")) return [n];
  const from = n.position?.start?.offset;
  const to = n.position?.end?.offset;
  if (from === undefined || to === undefined || to - from < sectionChars * 2) return [n];
  const parts: Element[] = [];
  let items: Element["children"] = [];
  let partStart = n.position!.start;
  let first = 0;
  let count = 0;
  const start = n.tagName === "ol" ? Number(n.properties?.start ?? 1) : 0;
  const flush = (end: NonNullable<Element["position"]>["end"]): void => {
    const props = { ...n.properties };
    if (parts.length) {
      props[LIST_CONT] = true;
      if (n.tagName === "ol" && start + first !== 1) props.start = start + first;
    }
    parts.push({ ...n, properties: props, children: items, position: { start: partStart, end } });
    items = [];
  };
  for (const c of n.children) {
    items.push(c);
    if (c.type !== "element" || c.tagName !== "li") continue;
    count++;
    const end = c.position?.end;
    if (end?.offset !== undefined && end.offset - partStart.offset! >= sectionChars) {
      flush(end);
      partStart = end;
      first = count;
    }
  }
  const last = parts[parts.length - 1];
  if (items.some((c) => c.type === "element") || !last) flush(n.position!.end);
  else {
    // Only line breaks after the last item: they end the last part.
    last.children.push(...items);
    last.position = { start: last.position!.start, end: n.position!.end };
  }
  for (const p of parts.slice(0, -1)) (p as Element).properties[LIST_CUT] = true;
  return parts;
}

export interface Sections {
  sections: SectionInfo[];
  headings: Heading[];
  groups: RootContent[][];
  /** The tree of the whole document, before it was split. */
  tree: Root;
}

export function readSections(q: Omit<ReadRequest, "id">, sectionChars = SECTION_CHARS): Sections {
  const { remarkPlugins, rehypePlugins } = markdownPlugins({
    // The address is made on the page, where the host's function is.
    fileLinks: q.wikilinks ? { wikilinkHref: () => "" } : undefined,
    ownTags: new Set(q.ownTags),
    lineOffset: q.lineOffset,
    glossaryTerms: new Map(q.glossary),
  });
  const processor = unified().use(remarkParse).use(remarkPlugins).use(remarkRehype, { allowDangerousHtml: true }).use(rehypePlugins);
  const tree = processor.runSync(processor.parse(q.text), q.text) as Root;
  // Whole top-level blocks per section. Nodes made by the plugins have no
  // place (the footnotes at the end): they go with the section before.
  const groups: RootContent[][] = [];
  const sections: SectionInfo[] = [];
  let group: RootContent[] = [];
  let from = 0;
  for (const n of tree.children.flatMap((n) => splitList(n, sectionChars))) {
    const end = n.position?.end?.offset;
    group.push(n);
    if (end !== undefined && end - from >= sectionChars) {
      groups.push(group);
      group = [];
      from = end;
    }
  }
  if (group.length) groups.push(group);
  const all: Heading[] = [];
  let line = 1;
  let start = 0;
  for (const g of groups) {
    const last = [...g].reverse().find((n) => n.position)?.position;
    const hs: Element[] = [];
    const ids: string[] = [];
    for (const n of g) {
      headings(n, hs);
      idsIn(n, ids);
    }
    for (const h of hs) if (Number(h.tagName[1]) <= 4) all.push({ id: String(h.properties?.id ?? ""), text: text(h), depth: Number(h.tagName[1]) });
    const to = last?.end?.offset ?? q.text.length;
    sections.push({ from: start, to, lineFrom: line, lineTo: last?.end?.line ?? line, ids });
    line = (last?.end?.line ?? line) + 1;
    start = to;
  }
  if (sections.length) sections[sections.length - 1]!.to = q.text.length;
  return { sections, headings: all, groups, tree };
}

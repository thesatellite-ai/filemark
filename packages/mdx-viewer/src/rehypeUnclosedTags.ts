// Keeps the text after a self-closed or unclosed component visible.
//
// The HTML parser (rehype-raw) only knows `/>` on tags like <br>. For any
// other tag, `<TaskStats md/>` or a `<Chart …>` with no `</Chart>` stays open
// and takes everything after it as its children, so that text vanished.
// This plugin runs right after rehype-raw and moves those children back
// out, after the tag:
//   - for every component of the viewer written with `/>`, which by its
//     writing has no children (also `<Heatmap src="…" />`);
//   - for a component that draws no children and was left open (no `/>`,
//     no closing tag); a short note then names the tag and its line, so
//     the writer can fix it.
// A tag closed with `</Tag>` is left exactly as it is, and so is an open
// component that reads its children as data (Heatmap, Treemap, FileTree …).
type Position = { start?: { line?: number; offset?: number }; end?: { offset?: number } };
type Node = {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
  value?: string;
  position?: Position;
};

/** Components in the viewer that draw no children (lower case, as the HTML
 *  parser names them). Components that read their children as data
 *  (Heatmap, Treemap, FileTree, Roadmap …) must not be listed here. */
export const DRAWS_NO_CHILDREN = new Set([
  "chart",
  "kanban",
  "datagrid",
  "tasklist",
  "taskstats",
  "tasktimeline",
  "docstatus",
  "readingtime",
  "lastupdated",
  "editthispage",
  "videoembed",
  "sparkline",
  "gauge",
  "backlinks",
  "packagebadge",
]);

/** Tags the viewer draws with its own component but that are HTML's own
 *  tags too; they keep HTML's rules. */
const HTML_TAGS = new Set(["p", "a", "table", "code", "pre", "details", "option", "iframe"]);

/** The viewer's own components among the tag names it draws itself, that
 *  is without HTML's own tags. */
export function componentTags(drawn: Iterable<string>): Set<string> {
  return new Set([...drawn].filter((tag) => !HTML_TAGS.has(tag)));
}

export interface UnclosedTagsOptions {
  /** The viewer's own components (see `componentTags`). */
  components: ReadonlySet<string>;
  /** Lines before the markdown body (front matter), so the note names the
   *  line in the file. */
  lineOffset?: number;
}

export default function rehypeUnclosedTags(options: UnclosedTagsOptions) {
  return (tree: Node, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : "";
    if (source) fix(tree, source, options);
  };
}

/** True when a written `/>` should end this element. */
function selfClosing(tag: string, options: UnclosedTagsOptions): boolean {
  return options.components.has(tag);
}

function fix(parent: Node, source: string, options: UnclosedTagsOptions): void {
  const kids = parent.children;
  if (!kids) return;
  // Index loop: children moved out are visited too (they may hold another
  // unclosed tag).
  for (let i = 0; i < kids.length; i++) {
    const node = kids[i];
    if (node.type !== "element") continue;
    const taken = node.children ?? [];
    const tag = node.tagName ?? "";
    const candidate = selfClosing(tag, options) || DRAWS_NO_CHILDREN.has(tag);
    const how = candidate && taken.length > 0 ? howWritten(node, source) : null;
    const takenBySelf = how?.kind === "self" && selfClosing(tag, options);
    const takenOpen = how?.kind === "open" && DRAWS_NO_CHILDREN.has(tag);
    if (how && (takenBySelf || takenOpen)) {
      node.children = [];
      const note = takenOpen ? [unclosedNote(how.name, node, options.lineOffset ?? 0)] : [];
      kids.splice(i + 1, 0, ...note, ...taken);
      i += note.length;
      continue;
    }
    fix(node, source, options);
  }
}

/** A start tag at a given place in the source: its name, and the `/` of a
 *  written `/>`. A `>` inside a quoted value (`filter="estimate>2h"`) does
 *  not end the tag. Each part starts with a different character (a quote or
 *  not), so a long tag or an unclosed quote is read once, not tried again in
 *  many ways. */
const START_TAG = /<([A-Za-z][\w-]*)(?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/y;
/** The same without quotes, for a tag the one above cannot read: a stray
 *  quote in an unquoted value (`title=it's`), as the HTML parser allows. */
const START_TAG_PLAIN = /<([A-Za-z][\w-]*)[^>]*?(\/?)>/y;

/** How the tag was written in the source: closed with `</Tag>`, self-closed
 *  with `/>`, or left open. Null when the source position is unknown. */
function howWritten(
  node: Node,
  source: string
): { kind: "closed" | "self" | "open"; name: string } | null {
  const start = node.position?.start?.offset;
  const end = node.position?.end?.offset;
  if (start == null || end == null) return null;
  // Read only the start tag and the end, not the whole element: an open
  // tag can hold the rest of a long document.
  START_TAG.lastIndex = start;
  START_TAG_PLAIN.lastIndex = start;
  const startTag = START_TAG.exec(source) ?? START_TAG_PLAIN.exec(source);
  if (!startTag || startTag[1].toLowerCase() !== node.tagName) return null;
  const name = startTag[1];
  // A closed element's position ends right after its `</tag>`.
  const tail = source.slice(Math.max(start, end - name.length - 16), end);
  if (new RegExp(`</${name}\\s*>$`, "i").test(tail)) {
    return { kind: "closed", name };
  }
  return { kind: startTag[2] ? "self" : "open", name };
}

function unclosedNote(name: string, node: Node, lineOffset: number): Node {
  const line = (node.position?.start?.line ?? 0) + lineOffset;
  const text = `<${name}> on line ${line} has no closing tag. End it with /> or add </${name}>.`;
  // A span drawn as a block, so it is valid inside a paragraph too.
  return {
    type: "element",
    tagName: "span",
    properties: {
      className: ["not-prose", "my-2", "block", "rounded", "border", "border-amber-500/40", "bg-amber-500/10", "px-2", "py-1", "text-xs", "text-muted-foreground"],
      role: "note",
      dataUnclosedTag: name,
    },
    children: [{ type: "text", value: text }],
  };
}

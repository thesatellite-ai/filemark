/**
 * The syntax tree helpers the plugins use (unist-util-visit,
 * mdast-util-find-and-replace) find each node's place among its parent's
 * children with `children.indexOf(node)`. For a document with many blocks
 * that is a search through all of them for every node: 100,000 headings took
 * 80 s to read (BIG_FILES.md, Findings). This plugin gives each long list of
 * children an `indexOf` that answers from a table instead, and checks every
 * answer against the list, so a plugin that changes the list is still
 * answered right (the table is made again). Not enumerable: copying the tree
 * (structured clone, JSON) leaves it out.
 */

import type { Processor } from "unified";

/** Lists of children shorter than this are searched as usual. */
const FAST_FROM = 256;

const nativeIndexOf = Array.prototype.indexOf;

function fastIndexOf(list: unknown[]): void {
  if (Object.prototype.hasOwnProperty.call(list, "indexOf")) return;
  let at = new Map<unknown, number>();
  Object.defineProperty(list, "indexOf", {
    configurable: true,
    enumerable: false,
    writable: true,
    value(this: unknown[], item: unknown, from?: number): number {
      if (from !== undefined || typeof item !== "object" || item === null) return nativeIndexOf.call(this, item, from);
      const known = at.get(item);
      if (known !== undefined && this[known] === item) return known;
      // New, or moved by a change to the list: the table is made again.
      at = new Map();
      for (let i = this.length - 1; i >= 0; i--) at.set(this[i], i);
      return at.get(item) ?? -1;
    },
  });
}

interface Parent {
  children?: unknown[];
}

function walk(node: Parent): void {
  const list = node.children;
  if (!Array.isArray(list)) return;
  if (list.length >= FAST_FROM) fastIndexOf(list);
  for (const child of list) if (child && typeof child === "object") walk(child as Parent);
}

/** The plugin for the Markdown tree. Two plugins, not one used twice:
 *  unified keeps a plugin used again in its first place only. Also while
 *  the text is read: GitHub's web links (remark-gfm) are found then. Used
 *  before remark-gfm, so it is the first to run there. */
export function remarkFastChildIndex(this: Processor) {
  const data = this.data();
  (data.fromMarkdownExtensions ??= []).push([{ transforms: [walk] }]);
  return (tree: Parent): void => walk(tree);
}

/** The plugin for the HTML tree. */
export function rehypeFastChildIndex() {
  return (tree: Parent): void => walk(tree);
}

/**
 * What makes a piece of an unread document (UnreadRest.tsx) a picture of it
 * and not a second copy: its elements have no `data-line`, no `id` and no
 * task line, so no link, line lookup, note, contents list or tick can take
 * them for the document. Their lines are kept under names of their own.
 */
import { createContext } from "react";
import type { PluggableList } from "unified";
import { lineInDocument, type Piece } from "./pieceAt";

/** The document's line of an element in a piece, and its last one. */
export const PIECE_LINE_ATTR = "data-fv-piece-line";
export const PIECE_LINE_END_ATTR = "data-fv-piece-line-end";
/** The line of a task in a piece, for its tick only. */
export const PIECE_TASK_LINE_ATTR = "data-fv-piece-task-line";

/** True for the components drawn in a piece. */
export const InPiece = createContext(false);

interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  position?: { start?: { line?: number }; end?: { line?: number } };
  children?: Node[];
}

const each = (node: Node, visit: (n: Node) => void): void => {
  visit(node);
  for (const c of node.children ?? []) each(c, visit);
};

/** Gives the nodes their lines in the document. */
function remarkPieceLines(piece: Pick<Piece, "from" | "head">) {
  return (tree: Node): void => {
    // Two nodes can share one position object.
    const done = new Set<object>();
    each(tree, (n) => {
      for (const p of [n.position?.start, n.position?.end]) {
        if (!p || p.line === undefined || done.has(p)) continue;
        done.add(p);
        p.line = lineInDocument(piece, p.line);
      }
    });
  };
}

/** Takes the marks off that the rest of the app looks for. The viewer's own
 *  components keep their `id`: they show it or use it, and give none to the page. */
function rehypePieceMarks(ownTags: ReadonlySet<string>) {
  return (tree: Node): void =>
    each(tree, (n) => {
      const p = n.properties;
      if (!p) return;
      const start = p["data-line"] ?? p.dataLine;
      const end = p["data-line-end"] ?? p.dataLineEnd;
      for (const k of ["data-line", "dataLine", "data-line-end", "dataLineEnd"]) delete p[k];
      if (start !== undefined) p[PIECE_LINE_ATTR] = String(start);
      if (end !== undefined) p[PIECE_LINE_END_ATTR] = String(end);
      if (ownTags.has(n.tagName ?? "")) return;
      delete p.id;
      delete p.name;
    });
}

/** The viewer's plugins, for a piece. The lines are moved just before they
 *  are stamped (the last plugin): the ones before read the piece's own text. */
export function piecePlugins(
  plugins: { remarkPlugins: PluggableList; rehypePlugins: PluggableList },
  piece: Pick<Piece, "from" | "head">,
  ownTags: ReadonlySet<string>,
): { remarkPlugins: PluggableList; rehypePlugins: PluggableList } {
  return {
    remarkPlugins: [...plugins.remarkPlugins.slice(0, -1), [remarkPieceLines, piece], ...plugins.remarkPlugins.slice(-1)],
    rehypePlugins: [...plugins.rehypePlugins, [rehypePieceMarks, ownTags]],
  };
}

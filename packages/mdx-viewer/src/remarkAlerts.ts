import { startsWithBracket, type MdNode } from "./remarkTaskStates";

/**
 * remark plugin: GitHub alerts (`> [!NOTE]`) become the `<Callout>` component.
 *
 * As on GitHub, the marker stands alone on the quote's first line, in any
 * letter case, and something follows it. Everything else stays a quote.
 *
 * Runs before remark-breaks, which splits text at line ends.
 */

const ALERTS: Record<string, { type: string; title: string }> = {
  note: { type: "note", title: "Note" },
  tip: { type: "tip", title: "Tip" },
  important: { type: "info", title: "Important" },
  warning: { type: "warning", title: "Warning" },
  caution: { type: "danger", title: "Caution" },
};

export function remarkAlerts() {
  return (tree: MdNode, file: unknown): void => {
    const source = String(file);
    const walk = (node: MdNode): void => {
      if (node.type === "blockquote") toCallout(node, source);
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

function toCallout(quote: MdNode, source: string): void {
  const paragraph = quote.children?.[0];
  const text = paragraph?.type === "paragraph" ? paragraph.children?.[0] : undefined;
  if (!quote.children || !paragraph?.children || text?.type !== "text") return;
  const match = /^\[!([a-z]+)\][ \t]*(?:\r?\n|$)/i.exec(text.value ?? "");
  const alert = match && ALERTS[match[1]!.toLowerCase()];
  if (!match || !alert || !startsWithBracket(text, source)) return;

  const rest = (text.value ?? "").slice(match[0].length);
  if (rest) {
    text.value = rest;
  } else {
    const next = paragraph.children[1];
    const lineEnds = match[0].endsWith("\n") || !next || next.type === "break";
    if (!lineEnds) return; // `[!NOTE] **text**`
    if (!next && quote.children.length === 1) return; // nothing to call out
    paragraph.children.splice(0, next?.type === "break" ? 2 : 1);
    if (paragraph.children.length === 0) quote.children.shift();
  }
  quote.data = { ...quote.data, hName: "callout", hProperties: { ...quote.data?.hProperties, ...alert } };
}

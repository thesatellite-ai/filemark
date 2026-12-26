import rehypeRaw from "rehype-raw";

type Node = { type: string; children?: Node[] };

/** True when the tree holds HTML written in the markdown: tags, comments and
 *  components (inline, in tables and lists too) all arrive as "raw" nodes. */
function hasRaw(node: Node): boolean {
  return node.type === "raw" || (node.children?.some(hasRaw) ?? false);
}

/**
 * rehype-raw, run only when the document has HTML in it. rehype-raw passes
 * the whole tree through an HTML parser, which costs about a quarter of the
 * time of showing a long document even when there is no HTML to read.
 */
export default function rehypeRawWhenNeeded(...args: Parameters<typeof rehypeRaw>): ReturnType<typeof rehypeRaw> {
  const transform = rehypeRaw(...args);
  // Without HTML the tree goes on as it is.
  return (tree, file) => (hasRaw(tree) ? transform(tree, file) : tree);
}

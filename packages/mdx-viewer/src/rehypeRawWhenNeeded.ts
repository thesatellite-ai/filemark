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
  // Without HTML the tree goes on as it is. The file is given with no text:
  // the HTML parser's tree takes every place from the file, and only for the
  // place of the whole document (unused) does it read the file's text line by
  // line, in time that grows with lines times length (vfile-location looks
  // for a "\r" to the end of the text on each line): 50 s for a 5 MB file.
  return (tree, file) => {
    if (!hasRaw(tree)) return tree;
    const noText = Object.create(file) as typeof file;
    noText.toString = () => "";
    return transform(tree, noText);
  };
}

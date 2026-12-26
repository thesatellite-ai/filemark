// Lets a component's closing tag sit on the line right after text.
//
//     <Heatmap>
//     day,commits
//     2026-01-05,3
//
//     2026-01-06,7
//     </Heatmap>
//
// The blank line ends the HTML block, so `2026-01-06,7` and `</Heatmap>`
// become one paragraph. The HTML parser ignores a closing tag found inside
// a paragraph that the tag did not open, so the component stayed open and
// took the rest of the document. This plugin moves such a closing tag out
// of the paragraph, to right after it, where the parser does close the
// component. Only the viewer's own components are touched; HTML's own tags
// keep HTML's rules. Runs after remark-breaks.

type MdNode = {
  type: string;
  value?: string;
  children?: MdNode[];
};

/** `</Name>` alone, as markdown keeps it (an "html" node). */
const CLOSING_TAG = /^<\/([A-Za-z][\w-]*)\s*>$/;

export interface ClosingTagLineOptions {
  /** The viewer's own components, lower case (see `componentTags`). */
  components: ReadonlySet<string>;
}

export default function remarkClosingTagLine(options: ClosingTagLineOptions) {
  return (tree: MdNode) => {
    move(tree, options.components);
  };
}

function move(parent: MdNode, components: ReadonlySet<string>): void {
  const kids = parent.children;
  if (!kids) return;
  for (let i = 0; i < kids.length; i++) {
    const node = kids[i];
    if (node.type === "paragraph") {
      const tag = trailingClosingTag(node, components);
      if (tag) kids.splice(i + 1, 0, tag);
      continue;
    }
    move(node, components);
  }
}

/** Takes a component's closing tag off the end of a paragraph when it is on
 *  a line of its own there, and returns it. */
function trailingClosingTag(paragraph: MdNode, components: ReadonlySet<string>): MdNode | null {
  const kids = paragraph.children ?? [];
  const last = kids[kids.length - 1];
  const name = last?.type === "html" ? CLOSING_TAG.exec(last.value ?? "")?.[1] : undefined;
  if (!name || !components.has(name.toLowerCase())) return null;
  // On a line of its own: after a line break (remark-breaks) or a newline.
  const before = kids[kids.length - 2];
  const ownLine =
    before?.type === "break" || (before?.type === "text" && (before.value ?? "").endsWith("\n"));
  if (!ownLine) return null;
  kids.pop();
  // The line break before it now ends the paragraph; drop it.
  if (before.type === "break") kids.pop();
  else before.value = (before.value ?? "").replace(/\n$/, "");
  return last;
}

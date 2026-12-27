/** What a diagram is called in a file name, by the word its source starts with. */
const KINDS: [RegExp, string][] = [
  [/^(flowchart|graph)/, "flowchart"],
  [/^sequencediagram/, "sequence-diagram"],
  [/^classdiagram/, "class-diagram"],
  [/^statediagram/, "state-diagram"],
  [/^erdiagram/, "er-diagram"],
  [/^gantt/, "gantt-chart"],
  [/^pie/, "pie-chart"],
  [/^mindmap/, "mindmap"],
  [/^timeline/, "timeline"],
  [/^journey/, "user-journey"],
  [/^gitgraph/, "git-graph"],
  [/^quadrantchart/, "quadrant-chart"],
  [/^xychart/, "xy-chart"],
  [/^sankey/, "sankey-diagram"],
  [/^block/, "block-diagram"],
  [/^architecture/, "architecture-diagram"],
  [/^c4/, "c4-diagram"],
];

/** The title the author gave a Mermaid diagram, and what kind it is. */
export function mermaidName(source: string): { title?: string; name: string } {
  let body = source;
  let title: string | undefined;
  const front = /^\s*---[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*---[ \t]*(?:\r?\n|$)/.exec(source);
  if (front) {
    title = /^title:[ \t]*(.+)$/m.exec(front[1]!)?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2");
    body = source.slice(front[0].length);
  }
  const lines = body
    .replace(/%%\{[\s\S]*?\}%%/g, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("%%"));
  const first = lines[0] ?? "";
  const kind = first.toLowerCase();
  const name = KINDS.find(([start]) => start.test(kind))?.[1] ?? "diagram";
  // "pie title Pets", or a line of its own; in a flowchart "title" is a node.
  if (!title && name !== "flowchart") {
    title = /^pie\b.*?\btitle\s+(.+)$/i.exec(first)?.[1] ?? lines.slice(1).map((line) => /^title:?\s+(.+)$/i.exec(line)?.[1]).find(Boolean);
    title = title?.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return { ...(title && { title }), name };
}

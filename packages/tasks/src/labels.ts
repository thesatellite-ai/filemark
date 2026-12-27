// The labels a task line can carry, in one list: how to write each one and
// the filter that finds it. The command help, the guides and the tests all
// read this list, so they can't drift apart.

export interface TaskLabel {
  /** The field, as filters and `--json` name it. */
  field: string;
  /** How to write it, at the end of the task line. */
  write: string;
  /** Other ways to write it, or null. */
  also: string | null;
  /** A filter that finds it. */
  filter: string;
}

export const TASK_LABELS: readonly TaskLabel[] = [
  { field: "owner", write: "@alice", also: "@alice @bob", filter: "owner=alice" },
  { field: "priority", write: "!p1", also: "!p0, !p3, !high, !med, !low", filter: "priority<=p1" },
  { field: "due", write: "~2026-12-20", also: "~today, ~eow, ~+3d", filter: "due<=2026-12-31" },
  { field: "start", write: "^2026-04-23", also: "^monday", filter: "start>=2026-04-01" },
  { field: "estimate", write: "&2h", also: "&30m, &3d, &1w", filter: "estimate>1h" },
  { field: "percent", write: "%60", also: null, filter: "percent>=50" },
  { field: "cost", write: "$1200", also: "$500usd", filter: "has:cost" },
  { field: "tag", write: "#backend", also: "#area/work", filter: "tag=backend" },
  { field: "project", write: "(launch)", also: null, filter: "project=launch" },
  { field: "area", write: ".work", also: ".work/home", filter: "area=work" },
  { field: "goal", write: "*q3-goal", also: null, filter: "goal=q3-goal" },
  { field: "recurrence", write: "every:weekly", also: "every:daily, every:mon,wed,fri, every:2weeks", filter: "is:recurring" },
  { field: "id", write: "^task-ship", also: null, filter: "after:task-ship" },
  { field: "after", write: "after:task-ship", also: "after:task-a,task-b", filter: "is:blocked" },
  { field: "related", write: "related:task-ship", also: null, filter: "has:dep" },
  { field: "created", write: "+2026-04-01", also: null, filter: "created>=2026-04-01" },
  { field: "completed", write: "=2026-04-19", also: null, filter: "completed>=2026-04-01" },
];

/** The list as short lines of text, for command help. */
export function taskLabelLines(): string[] {
  return TASK_LABELS.map((l) => `${l.field} ${l.write}${l.also ? ` (also ${l.also})` : ""}, filter ${l.filter}`);
}

/** The list as a markdown table. The guides carry this exact table, which a
 *  test checks, so they say what the parser reads. */
export function taskLabelTable(): string {
  const code = (s: string): string => s.split(", ").map((w) => `\`${w}\``).join(", ");
  return [
    "| Label | Write | Also | Filter |",
    "|---|---|---|---|",
    ...TASK_LABELS.map((l) => `| ${l.field} | \`${l.write}\` | ${l.also ? code(l.also.replace(/; /g, ", ")) : ""} | \`${l.filter}\` |`),
  ].join("\n");
}

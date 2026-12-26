import type { TaskStatus } from "@filemark/tasks";

/**
 * remark plugin: checkboxes for the task states GFM does not have.
 *
 * remark-gfm only knows `[ ]` and `[x]`. It leaves `- [/] text` as an ordinary
 * bullet that starts with the text "[/] ", although @filemark/tasks reads it as
 * a task. This turns that text into the same checkbox element, plus the state.
 *
 * Runs before remark-breaks, which splits text at line ends.
 */

export type ExtraTaskState = Exclude<TaskStatus, "todo" | "done">;

/** Same characters as STATUS_MAP in @filemark/tasks. */
const STATES: Record<string, ExtraTaskState> = {
  "/": "wip",
  "-": "cancelled",
  "!": "blocked",
  "?": "question",
};

export const TASK_STATE_LABELS: Record<ExtraTaskState, string> = {
  wip: "In progress",
  cancelled: "Cancelled",
  blocked: "Blocked",
  question: "Question",
};

export interface MdNode {
  type: string;
  value?: string;
  checked?: boolean | null;
  children?: MdNode[];
  position?: { start: { line: number; offset?: number } };
  data?: { hName?: string; hProperties?: Record<string, unknown> };
}

/** True when `node` starts with a real "[": `\[` has the same text. */
export function startsWithBracket(node: MdNode, source: string): boolean {
  const at = node.position?.start.offset;
  return at === undefined || source[at] === "[";
}

export function remarkTaskStates() {
  return (tree: MdNode, file: unknown): void => {
    const source = String(file);
    const walk = (node: MdNode): void => {
      if (node.type === "listItem" && typeof node.checked !== "boolean") addCheckbox(node, source);
      node.children?.forEach(walk);
      if (node.type === "list") keepBullets(node);
    };
    walk(tree);
  };
}

/** `contains-task-list` hides the bullets of plain items too. A list gets it only
 *  for GFM tasks, so `- [/]` next to plain items does not cost them theirs. */
function keepBullets(list: MdNode): void {
  const items = list.children ?? [];
  if (items.some((item) => typeof item.checked === "boolean")) return;
  if (!items.some((item) => item.data?.hProperties?.className)) return; // no task at all
  list.data = { ...list.data, hProperties: { ...list.data?.hProperties, className: [] } };
}

function addCheckbox(item: MdNode, source: string): void {
  const paragraph = item.children?.[0];
  const text = paragraph?.type === "paragraph" ? paragraph.children?.[0] : undefined;
  if (!paragraph?.children || text?.type !== "text") return;
  const match = /^\[([/\-!?])\][ \t]+/.exec(text.value ?? "");
  if (!match || !startsWithBracket(text, source)) return;
  text.value = (text.value ?? "").slice(match[0].length);
  paragraph.children.unshift(
    {
      type: "taskState",
      data: {
        hName: "input",
        hProperties: { type: "checkbox", disabled: true, "data-fv-state": STATES[match[1]!] },
      },
    },
    { type: "text", value: " " },
  );
  item.data = { ...item.data, hProperties: { ...item.data?.hProperties, className: ["task-list-item"] } };
}

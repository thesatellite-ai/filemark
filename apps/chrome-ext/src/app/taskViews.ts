// How the task panel orders and filters tasks. No React, so the desktop app's
// `filemark tasks` command gives the same answers as the panel.

/** The panel's order. Filters keep it. */
export const TASK_SORT = "priority:asc,due:asc,text:asc";

/** Smart filter tab → predicate expression. */
export const FILTER_TABS: Array<{ id: string; label: string; filter: string }> = [
  { id: "all", label: "All", filter: "" },
  { id: "open", label: "Open", filter: "is:open" },
  { id: "today", label: "Today", filter: "is:today" },
  { id: "week", label: "This week", filter: "is:today OR is:tomorrow OR is:upcoming" },
  { id: "overdue", label: "Overdue", filter: "is:overdue" },
  { id: "blocked", label: "Blocked", filter: "is:blocked" },
];

/** Files the panel reads tasks from. */
export const TASK_EXTS = new Set(["md", "mdx", "markdown"]);

// ─────────────────────────────────────────────────────────────────────────
// TaskPanel — cross-file task dashboard (Phase 4).
//
// Right-edge side panel showing an aggregated view of every task across
// every indexed doc: the opened ones, and in the desktop app the whole
// project. Design mirrors the single-doc
// <TaskList> but sources from `useTaskIndex` (see ../taskIndex.ts) and
// adds smart filter tabs + click-to-source navigation.
//
// Layout:
//
//   ┌── Tasks · (n total) ──────────── [ x ]┐
//   │ [All] [Today] [Week] [Overdue] [Open] │   filter tabs
//   │ [ 🔍 search ] [ ▼ group by status ▼ ] │   search + group chooser
//   ├────────────────────────────────────────┤
//   │ ┌─ Todo · 3 ─────────────────────────┐ │
//   │ │ ☐ Ship datagrid v2  @alice !P0 …  │ │   rows — click opens source
//   │ │ ☐ Refactor auth  @grace !P1 …     │ │
//   │ ├─ WIP · 2 ─────────────────────────┤ │
//   │ │ ◐ Kanban polish @linus · sprint.md │ │   file:line badge on each row
//   │ └────────────────────────────────────┘ │
//   └────────────────────────────────────────┘
//
// Implementation notes:
//
//   - Reads tasks reactively from useTaskIndex (Zustand selective
//     subscription; only re-renders when any file's task set changes).
//
//   - Uses the same predicate + group + sort facilities as <TaskList>
//     (filterTasks, groupTasks, sortTasks) from @filemark/tasks — so
//     the filter tab "Today" becomes `is:today`, "Overdue" becomes
//     `is:overdue`, etc.
//
//   - Only the rows in view are in the DOM, so a list of thousands
//     scrolls and filters like a short one.
//
//   - Clicking a row calls `openTaskLocation(fileId, line)` in the library
//     store, which activates the file AND bumps `scrollTarget` so the
//     Viewer scrolls to the source bullet.
//
//   - "Group by" state is local to the panel (doesn't persist) so the
//     user can riff on views without polluting UIPrefs. Filter tab is
//     also local. Revisit if users ask for persistence.
//
// Related:
//   docsi/TASKS_PLAN.md §10.5 (side panel design).
// ─────────────────────────────────────────────────────────────────────────

import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { X, Search, ChevronDown } from "lucide-react";
import {
  filterTasks,
  groupTasks,
  sortTasks,
  type Task,
  type GroupBy,
} from "@filemark/tasks";
import { TaskDetailSheet } from "@filemark/mdx";
import { getHost } from "../host";
import { useLibrary } from "../store";
import { useTaskIndex } from "../taskIndex";
import { cn } from "@/lib/utils";

/** Smart filter tab → predicate expression. */
const FILTER_TABS: Array<{ id: string; label: string; filter: string }> = [
  { id: "all", label: "All", filter: "" },
  { id: "open", label: "Open", filter: "is:open" },
  { id: "today", label: "Today", filter: "is:today" },
  { id: "week", label: "This week", filter: "is:today OR is:tomorrow OR is:upcoming" },
  { id: "overdue", label: "Overdue", filter: "is:overdue" },
  { id: "blocked", label: "Blocked", filter: "is:blocked" },
];

const GROUP_OPTIONS: Array<{ id: GroupBy | ""; label: string }> = [
  { id: "", label: "(flat)" },
  { id: "status", label: "Status" },
  { id: "owner", label: "Owner" },
  { id: "priority", label: "Priority" },
  { id: "project", label: "Project" },
  { id: "file", label: "File" },
  { id: "due-bucket", label: "Due bucket" },
  { id: "tag", label: "Tag" },
];

export function TaskPanel() {
  const openTaskLocation = useLibrary((s) => s.openTaskLocation);
  const setTasksOpen = useLibrary((s) => s.setTasksOpen);
  const activeFileId = useLibrary((s) => s.activeFileId);

  // Deferred, so typing stays quick while a long list is filtered.
  const index = useDeferredValue(useTaskIndex((s) => s.index));
  const progress = useTaskIndex((s) => s.progress);
  // Files that left the library take their tasks with them.
  const fileCount = useLibrary((s) => Object.keys(s.files).length);
  const { sources, sorted } = useMemo(() => {
    const { files, folders } = useLibrary.getState();
    const manyFolders = Object.keys(folders).length > 1;
    const sources = new Map<Task, Source>();
    for (const fileId in index) {
      const file = files[fileId];
      if (!file) continue;
      const { tasks, lineOffset, filePath } = index[fileId];
      const folder = manyFolders && file.folderId ? folders[file.folderId] : undefined;
      const path = folder ? `${folder.label ?? folder.name}/${filePath}` : filePath;
      for (const t of tasks) sources.set(t, { fileId, path, line: (t.line ?? 0) + lineOffset });
    }
    // Sorted once here. Filters and groups keep the order.
    return { sources, sorted: sortTasks([...sources.keys()], "priority:asc,due:asc,text:asc") };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, fileCount]);

  const [tab, setTab] = useState<string>("open");
  const [search, setSearch] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy | "">("status");
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<Task | null>(null);

  // Compose the active filter from tab + search. Search matches the whole
  // line (so owners, tags and dates too), the project and the file.
  const query = useDeferredValue(search).trim().toLowerCase();
  const groups = useMemo(() => {
    const tabFilter = FILTER_TABS.find((t) => t.id === tab)?.filter ?? "";
    let shown = tabFilter ? filterTasks(sorted, tabFilter) : sorted;
    if (query) {
      shown = shown.filter((t) =>
        `${t.text} ${t.raw} ${t.project ?? ""} ${sources.get(t)?.path ?? ""}`.toLowerCase().includes(query)
      );
    }
    if (groupBy === "file") return groupByFile(shown, sources);
    return groupBy ? groupTasks(shown, groupBy) : [{ key: "", tasks: shown }];
  }, [sorted, sources, tab, query, groupBy]);

  const totalRendered = useMemo(() => {
    // A task with two owners is in two groups, but it is one task.
    const seen = new Set<Task>();
    for (const g of groups) for (const t of g.tasks) seen.add(t);
    return seen.size;
  }, [groups]);

  // One flat list of headers and tasks, so only what is in view gets drawn.
  const items = useMemo(() => {
    const out: Item[] = [];
    for (const { key, tasks } of groups) {
      if (tasks.length === 0) continue;
      const header = groupBy ? out.push({ kind: "group", key, count: tasks.length }) - 1 : -1;
      if (groupBy && closed.has(key)) continue;
      for (const task of tasks) out.push({ kind: "task", group: key, task, header });
    }
    return out;
  }, [groups, groupBy, closed]);

  const scroller = useRef<HTMLDivElement>(null);
  const list = useVirtualizer({
    count: items.length,
    getScrollElement: () => scroller.current,
    estimateSize: (i) => (items[i]?.kind === "group" ? 24 : 53),
    getItemKey: (i) => {
      const item = items[i];
      if (item.kind === "group") return `g:${item.key}`;
      const at = sources.get(item.task);
      return `${item.group}:${at?.fileId}:${at?.line}`;
    },
    overscan: 8,
  });
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [tab, query, groupBy]);

  // The header of the group at the top stays in view.
  const top = items[list.range?.startIndex ?? 0];
  const header = top?.kind === "task" ? items[top.header] : top;

  // Closing a group from that header would else land somewhere below it.
  const keepInView = useRef<number | null>(null);
  const toggle = (key: string): void => {
    const next = new Set(closed);
    if (!next.delete(key)) next.add(key);
    setClosed(next);
    const at = items.findIndex((i) => i.kind === "group" && i.key === key);
    if (at < (list.range?.startIndex ?? 0)) keepInView.current = at;
  };
  useEffect(() => {
    if (keepInView.current !== null) list.scrollToIndex(keepInView.current, { align: "start" });
    keepInView.current = null;
  }, [closed, list]);

  return (
    <aside className="bg-background flex h-full w-[380px] shrink-0 flex-col border-l">
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span className="text-sm font-semibold">Tasks</span>
          <span className="text-muted-foreground tabular-nums text-xs">
            {totalRendered}
            {totalRendered !== sorted.length && (
              <span className="opacity-60"> / {sorted.length}</span>
            )}
          </span>
        </div>
        <button
          className="hover:bg-accent rounded-sm p-1 text-muted-foreground hover:text-foreground"
          onClick={() => setTasksOpen(false)}
          aria-label="Close tasks panel"
          title="Close (⌘T)"
        >
          <X className="size-4" />
        </button>
      </header>

      {/* Filter tabs ------------------------------------------------ */}
      <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1.5">
        {FILTER_TABS.map((f) => (
          <button
            key={f.id}
            className={cn(
              "rounded-sm px-2 py-0.5 text-[11px] font-medium transition-colors",
              tab === f.id
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
            aria-pressed={tab === f.id}
            onClick={() => setTab(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Search + group chooser ------------------------------------- */}
      <div className="flex items-center gap-2 border-b px-2 py-1.5">
        <div className="relative flex-1">
          <Search className="text-muted-foreground pointer-events-none absolute left-1.5 top-1/2 size-3 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tasks…"
            aria-label="Search tasks"
            className="bg-background placeholder:text-muted-foreground/60 focus-visible:border-ring h-6 w-full rounded-sm border pl-6 pr-1 text-[11px] outline-none"
          />
        </div>
        <GroupSelect value={groupBy} onChange={(v) => {
          setGroupBy(v);
          setClosed(new Set());
        }} />
      </div>

      {/* Scrollable body -------------------------------------------- */}
      <div className="relative min-h-0 flex-1">
        {header?.kind === "group" && (
          <GroupHeader
            item={header}
            groupBy={groupBy}
            closed={closed.has(header.key)}
            onToggle={toggle}
            className="absolute inset-x-0 top-0 z-10"
          />
        )}
        <div ref={scroller} className="h-full overflow-auto">
          {items.length === 0 ? (
            <div className="text-muted-foreground mx-auto mt-8 max-w-[220px] text-center text-xs italic">
              {sorted.length > 0
                ? "No tasks match the current filter."
                : progress
                  ? "Looking for tasks…"
                  : getHost().text.noTasks}
            </div>
          ) : (
            <div role="list" className="relative" style={{ height: list.getTotalSize() }}>
              {list.getVirtualItems().map((row) => {
                const item = items[row.index];
                const at = item.kind === "task" ? sources.get(item.task) : undefined;
                return (
                  <div
                    key={row.key}
                    ref={list.measureElement}
                    data-index={row.index}
                    role="listitem"
                    className="absolute inset-x-0 top-0"
                    style={{ transform: `translateY(${row.start}px)` }}
                  >
                    {item.kind === "group" ? (
                      <GroupHeader item={item} groupBy={groupBy} closed={closed.has(item.key)} onToggle={toggle} />
                    ) : (
                      at && (
                        <TaskPanelRow
                          task={item.task}
                          at={at}
                          isActive={at.fileId === activeFileId}
                          onOpenLocation={openTaskLocation}
                          onOpenDetail={setSheet}
                        />
                      )
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Footer — quick help / stats --------------------------------- */}
      <footer className="text-muted-foreground flex items-center justify-between border-t px-3 py-1 text-[10px]">
        <span className="tabular-nums opacity-80">
          {progress
            ? `Reading ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()} files…`
            : `${Object.keys(index).length.toLocaleString()} file${Object.keys(index).length === 1 ? "" : "s"} indexed`}
        </span>
        <span className="opacity-60">⌘T to toggle</span>
      </footer>
      {sheet && <TaskDetailSheet task={sheet} open onClose={() => setSheet(null)} />}
    </aside>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Group header + rows
// ─────────────────────────────────────────────────────────────────────────

/** Where a task is. `path` starts with the folder when there are several. */
interface Source {
  fileId: string;
  path: string;
  line: number;
}

type GroupItem = { kind: "group"; key: string; count: number };
/** `header` is the place of the task's group in the list, or -1. */
type Item = GroupItem | { kind: "task"; group: string; task: Task; header: number };

/** With the folder in the path: two folders can both have a TODO.md. */
function groupByFile(tasks: Task[], sources: Map<Task, Source>): { key: string; tasks: Task[] }[] {
  const groups = new Map<string, Task[]>();
  for (const t of tasks) {
    const path = sources.get(t)?.path ?? "";
    const group = groups.get(path);
    if (group) group.push(t);
    else groups.set(path, [t]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, group]) => ({ key, tasks: group.sort((a, b) => (a.line ?? 0) - (b.line ?? 0)) }));
}

const STATUS_LABELS: Record<string, string> = {
  todo: "To do",
  wip: "In progress",
  blocked: "Blocked",
  question: "Question",
  done: "Done",
  cancelled: "Cancelled",
};

function GroupHeader({
  item,
  groupBy,
  closed,
  onToggle,
  className,
}: {
  item: GroupItem;
  groupBy: GroupBy | "";
  closed: boolean;
  onToggle: (key: string) => void;
  className?: string;
}) {
  const label = item.key === "_" ? `No ${groupBy}` : groupBy === "status" ? STATUS_LABELS[item.key] : item.key;
  return (
    <button
      type="button"
      aria-expanded={!closed}
      onClick={() => onToggle(item.key)}
      title={label}
      className={cn(
        "bg-muted text-muted-foreground hover:text-foreground flex h-6 w-full items-center gap-1.5 border-b px-2 text-left text-[10px] font-semibold tracking-wider",
        groupBy !== "file" && "uppercase",
        className
      )}
    >
      <ChevronDown className={cn("size-3 shrink-0", closed && "-rotate-90")} />
      <span className="flex-1 truncate">{label}</span>
      <span className="tabular-nums opacity-70">{item.count.toLocaleString()}</span>
    </button>
  );
}

function TaskPanelRow({
  task,
  at,
  isActive,
  onOpenLocation,
  onOpenDetail,
}: {
  task: Task;
  at: Source;
  isActive: boolean;
  onOpenLocation: (fileId: string, line: number) => void;
  onOpenDetail: (task: Task) => void;
}) {
  const glyph = statusGlyph(task.status);
  const struck = task.status === "done" || task.status === "cancelled";
  const hasDetail = !!task.detail && task.detail.trim().length > 0;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          if (task.line != null) onOpenLocation(at.fileId, task.line);
        }}
        className={cn(
          "flex w-full items-start gap-2 border-b px-3 py-1.5 text-left text-[12px] leading-snug transition-colors",
          "hover:bg-accent",
          isActive && "bg-accent/30"
        )}
        title={`${at.path}:${at.line}`}
      >
        <span className="text-muted-foreground w-4 shrink-0 select-none">
          {glyph}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className={cn("break-words", struck && "line-through opacity-60")}>
            {task.text || <span className="italic opacity-60">(empty)</span>}
          </span>
          <span className="flex flex-wrap gap-1">
            {hasDetail && (
              <span
                role="button"
                tabIndex={0}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenDetail(task);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenDetail(task);
                  }
                }}
                className="fv-chip fv-chip--detail cursor-pointer"
                title="Open task detail"
              >
                📎 detail
              </span>
            )}
            {task.priority && (
              <span className={`fv-chip ${priorityClass(task.priority)}`}>
                {task.priority.toUpperCase()}
              </span>
            )}
            {task.owners.map((o) => (
              <span key={o} className="fv-chip fv-chip--owner">
                @{o}
              </span>
            ))}
            {task.due?.iso && (
              <span className={`fv-chip ${dueToneClass(task.due.iso, task.status)}`}>
                ~{task.due.iso}
              </span>
            )}
            {task.project && (
              <span className="fv-chip fv-chip--project">
                ({task.project})
              </span>
            )}
            <span className="text-muted-foreground text-[10px] tabular-nums">
              {basename(at.path)}:{at.line}
            </span>
          </span>
        </span>
      </button>
    </>
  );
}

function GroupSelect({
  value,
  onChange,
}: {
  value: GroupBy | "";
  onChange: (v: GroupBy | "") => void;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as GroupBy | "")}
        className="bg-background hover:bg-accent focus-visible:border-ring h-6 appearance-none rounded-sm border pl-2 pr-6 text-[11px] outline-none"
        aria-label="Group by"
        title="Group by"
      >
        {GROUP_OPTIONS.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown className="text-muted-foreground pointer-events-none absolute right-1 top-1/2 size-3 -translate-y-1/2" />
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────

function statusGlyph(s: string): string {
  switch (s) {
    case "todo":
      return "☐";
    case "wip":
      return "◐";
    case "done":
      return "☑";
    case "blocked":
      return "⚠";
    case "question":
      return "?";
    case "cancelled":
      return "⊘";
    default:
      return "·";
  }
}

function priorityClass(p: string): string {
  switch (p) {
    case "p0":
      return "fv-chip--danger";
    case "p1":
      return "fv-chip--warn";
    case "p2":
      return "fv-chip--info";
    default:
      return "fv-chip--muted";
  }
}

function dueToneClass(iso: string, status: string): string {
  if (status === "done" || status === "cancelled") return "fv-chip--muted";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(iso);
  const delta = Math.round((d.getTime() - today.getTime()) / 86400000);
  if (delta < 0) return "fv-chip--danger";
  if (delta <= 1) return "fv-chip--warn";
  return "fv-chip--info";
}

function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx >= 0 ? path.slice(idx + 1) : path;
}

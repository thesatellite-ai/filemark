import { describe, expect, it } from "vitest";
import { FILTER_WORDS, filterProblems, filterTasks, sortTasks, type Task } from "@filemark/tasks";
import { readTasks } from "@/app/taskIndex";
import { FILTER_TABS, TASK_SORT } from "@/app/taskViews";
import { findTasks, tasksIn, type TaskSource } from "../../src/main/tasks";

// `filemark tasks` runs in the app's main process; the task panel in the
// window. For the same files and filter they must list the same tasks, in the
// same order, at the same lines.

const files: TaskSource[] = [
  {
    path: "/work/site/PLAN.md",
    relPath: "PLAN.md",
    text: [
      "---",
      "title: Plan",
      "---",
      "# Plan",
      "",
      "- [ ] Write the intro !p1 @alice ~2020-01-02",
      "- [x] Pick a name @bob",
      "- [/] Draw the map !p2 ^map",
      "- [!] Ship it after:map ~2999-01-01",
      "- [ ] Call the printer ~today",
    ].join("\n"),
  },
  {
    path: "/work/site/notes/week.md",
    relPath: "notes/week.md",
    text: ["## Week", "- [ ] Water the plants @alice !p3", "- [?] Which colour? #area/design", "- [-] Old idea", "- [ ] Book a room ~tomorrow"].join("\n"),
  },
  { path: "/work/site/empty.md", relPath: "empty.md", text: "No tasks here.\n" },
];

const read = files.map(tasksIn);

/** What the panel lists for a filter: its sort, then the filter, as TaskPanel does. */
function panel(filter: string): { path: string; line: number; text: string }[] {
  const where = new Map<Task, { path: string; line: number }>();
  for (const f of files) {
    const cell = readTasks(f.text, f.relPath.split("/").pop()!, f.relPath);
    for (const t of cell.tasks) where.set(t, { path: f.path, line: (t.line ?? 0) + cell.lineOffset });
  }
  const sorted = sortTasks([...where.keys()], TASK_SORT);
  const shown = filter ? filterTasks(sorted, filter) : sorted;
  return shown.map((t) => ({ ...where.get(t)!, text: t.text }));
}

const command = (filter: string) => findTasks(read, { filter }).map(({ path, line, text }) => ({ path, line, text }));

describe("filemark tasks and the task panel", () => {
  const filters = [...FILTER_TABS.map((t) => t.filter), "owner=alice", "priority<=p2", "tag=area/design", "NOT is:done"];
  for (const filter of filters) {
    it(`list the same tasks for "${filter || "all"}"`, () => {
      const expected = panel(filter);
      expect(command(filter)).toEqual(expected);
    });
  }

  it("finds every task, with its line in the whole file", () => {
    const all = command("");
    expect(all).toHaveLength(9);
    expect(all.find((t) => t.text.startsWith("Write the intro"))).toMatchObject({ path: "/work/site/PLAN.md", line: 6 });
    expect(all.find((t) => t.text.startsWith("Book a room"))).toMatchObject({ path: "/work/site/notes/week.md", line: 5 });
    // The filters really pick: each tab here has some tasks, and fewer than all.
    for (const filter of ["is:overdue", "is:today", "is:blocked", "owner=alice"]) {
      expect(command(filter).length, filter).toBeGreaterThan(0);
      expect(command(filter).length, filter).toBeLessThan(all.length);
    }
  });

  it("filters the whole project before keeping one file", () => {
    // "Ship it" waits for a task of the same file; the filter must see it.
    const blocked = findTasks(read, { filter: "is:blocked", only: (p) => p === "/work/site/PLAN.md" });
    expect(blocked.map((t) => t.path)).toEqual(panel("is:blocked").map((t) => t.path).filter((p) => p === "/work/site/PLAN.md"));
    expect(findTasks(read, { only: (p) => p.endsWith("week.md") }).every((t) => t.path.endsWith("week.md"))).toBe(true);
  });

  it("refuses a filter or sort it can't read", () => {
    expect(() => findTasks(read, { filter: "owner=" })).toThrow(/can't be read/);
    expect(() => findTasks(read, { sort: "colour:asc" })).toThrow(/Can't sort by "colour"/);
  });
});

describe("a filter or sort with a word that is not known", () => {
  const wrong: [string, RegExp][] = [
    ["is:bogusword", /There is no "is:bogusword".*open, done, overdue/],
    ["is:open AND is:urgent", /There is no "is:urgent"/],
    ["is:stale", /not built yet/],
    ["has:nothing", /There is no "has:nothing".*due, start/],
    ["assignee=alice", /There is no field "assignee"\. Fields: status, priority, owner/],
    ["status=doing", /There is no status "doing"\. Statuses: todo, wip/],
    ["priority=high", /!high in a task is p0\. Priorities, highest first: p0, p1, p2, p3/],
    ["owner=@alice", /Write owner=alice, without the @/],
    ["due<someday", /"someday" is not a date/],
    ["estimate>long", /"long" is not an estimate.*30m, 2h, 3d or 1w/],
    ["is:open AND (", /can't be read/],
  ];
  for (const [filter, says] of wrong) it(`refuses "${filter}" on the command line`, () => expect(() => findTasks(read, { filter })).toThrow(says));

  it("refuses a sort it can't do", () => {
    expect(() => findTasks(read, { sort: "size:asc" })).toThrow(/Can't sort by "size"\. Use: status, priority, due/);
    expect(() => findTasks(read, { sort: "due:up" })).toThrow(/Can't sort due by "up"/);
    expect(() => findTasks(read, { sort: "" })).toThrow(/The sort is empty/);
  });

  it("still draws in the panel and in documents as before", () => {
    // An unknown word fits nothing, and a filter that can't be read is no filter.
    const all = panel("");
    expect(panel("is:bogusword")).toEqual([]);
    expect(panel("is:open AND (")).toEqual(all);
  });

  it("knows every word it lists, and what the guides use", () => {
    const good = [...FILTER_WORDS.is.map((w) => `is:${w}`), ...FILTER_WORDS.has.flatMap((w) => [`has:${w}`, `missing:${w}`]), ...FILTER_WORDS.status.map((w) => `status=${w}`), ...FILTER_WORDS.priority.map((w) => `priority<=${w}`), "NOT status in (done, cancelled)", 'due<="+7d"', "due<eow", "due=2026-05", "x-team=red", "estimate>3600", "", ...FILTER_TABS.map((t) => t.filter)];
    for (const filter of good) expect(filterProblems(filter), filter).toEqual([]);
  });
});

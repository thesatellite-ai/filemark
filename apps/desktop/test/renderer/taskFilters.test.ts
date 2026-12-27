import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { extractTasks, filterProblems, filterTasks, TasksProvider } from "@filemark/tasks";
import { KanbanFromTasks } from "../../../../packages/mdx-viewer/src/components/KanbanFromTasks";
import { TaskList } from "../../../../packages/mdx-viewer/src/components/TaskList";
import { TaskTimeline } from "../../../../packages/mdx-viewer/src/components/TaskTimeline";
import { findTasks, tasksIn } from "../../src/main/tasks";

const day = (n: number): string => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Every task has a date, so the timeline can draw it.
const text = [
  `- [ ] Oak data grid @alice @bob #garden #area/north &2h ~${day(1)}`,
  `- [/] Birch grid of data @bob #garden ~${day(3)}`,
  `- [x] Cedar @alice &30m ~${day(4)}`,
  `- [-] Maple say "hi" @alicex #house ~${day(-2)}`,
  `- [ ] Willow !p0 &1d ~${day(20)}`,
].join("\n");
const NAMES = ["Oak", "Birch", "Cedar", "Maple", "Willow"];
const tasks = extractTasks(text, { file: "plan.md" });
const names = (of: string): string[] => NAMES.filter((n) => of.includes(n));
const drawn = (view: unknown, filter: string): string[] =>
  names(renderToStaticMarkup(createElement(TasksProvider, { value: tasks, children: createElement(view as ComponentType<Record<string, unknown>>, { filter, "group-by": "owner", lane: "owner", md: "" }) })));

const cases: [string, string[]][] = [
  // Several owners or tags: one that fits is enough; "!=" and "not in" want none.
  ["owner=alice", ["Oak", "Cedar"]],
  ["owner=bob", ["Oak", "Birch"]],
  ["owner=alice AND owner=bob", ["Oak"]],
  ["owner!=alice", ["Birch", "Maple", "Willow"]],
  ["NOT owner=alice", ["Birch", "Maple", "Willow"]],
  ["owner in (alice, zoe)", ["Oak", "Cedar"]],
  ["owner not in (alice, bob)", ["Maple", "Willow"]],
  ["NOT owner in (alice, bob)", ["Maple", "Willow"]],
  ['owner=""', ["Willow"]],
  ["tag=garden", ["Oak", "Birch"]],
  ["tag=area/north", ["Oak"]],
  ["tag!=garden", ["Cedar", "Maple", "Willow"]],
  ["tag in (house, area/north)", ["Oak", "Maple"]],
  ["tag not in (garden, house)", ["Cedar", "Willow"]],
  // not in, for a field with one value
  ["status not in (done, cancelled)", ["Oak", "Birch", "Willow"]],
  ["status NOT IN (done, cancelled) AND owner=bob", ["Oak", "Birch"]],
  ["NOT status not in (done, cancelled)", ["Cedar", "Maple"]],
  ["priority not in (p1, p2)", NAMES],
  // Words in quotes
  ['text:"data grid"', ["Oak"]],
  ["text:'grid of data' AND status=wip", ["Birch"]],
  ['text:"say \\"hi\\""', ["Maple"]],
  ["text:grid", ["Oak", "Birch"]],
  ['contains:"@alice @bob"', ["Oak"]],
  // Days from today
  ["due<=+3d", ["Oak", "Birch", "Maple"]],
  ['due<="+3d"', ["Oak", "Birch", "Maple"]],
  ["due>+1w", ["Willow"]],
  ["due<-1d", ["Maple"]],
  ["due=+3d", ["Birch"]],
  ["due in (+3d, +4d)", ["Birch", "Cedar"]],
  ["due>=today AND due<=+1w", ["Oak", "Birch", "Cedar"]],
  // Estimates, written as in a task; a bare number is seconds
  ["estimate>=2h", ["Oak", "Willow"]],
  ["estimate>2h", ["Willow"]],
  ["estimate<1.5h", ["Cedar"]],
  ["estimate=120m", ["Oak"]],
  ["estimate in (30m, 24h)", ["Cedar", "Willow"]],
  ["estimate>=7200", ["Oak", "Willow"]],
];

describe("a filter finds the same tasks everywhere", () => {
  for (const [filter, want] of cases) {
    it(filter, () => {
      expect(filterProblems(filter)).toEqual([]);
      expect(filterTasks(tasks, filter).map((t) => names(t.text)[0]), "the panel").toEqual(want);
      expect(names(findTasks([tasksIn({ path: "/plan.md", relPath: "plan.md", text })], { filter }).map((t) => t.text).join()), "filemark tasks").toEqual(want);
      expect(drawn(TaskList, filter), "TaskList").toEqual(want);
      expect(drawn(KanbanFromTasks, filter), "Kanban").toEqual(want);
      expect(drawn(TaskTimeline, filter), "TaskTimeline").toEqual(want);
    });
  }
});

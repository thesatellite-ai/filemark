import { describe, expect, it } from "vitest";
import { filterProblems, filterTasks, parseTaskLine, TASK_LABELS, visibleTaskText, type Task } from "@filemark/tasks";
import { findTasks, tasksIn } from "../../src/main/tasks";

// A task line keeps every word a reader wrote: labels become fields, any
// other word stays in the text, the same in the page, the panel and
// `filemark tasks`. A label written wrong is told in words, and only then.

const NOW = new Date("2026-12-01T12:00:00Z");
const task = (body: string): Task => parseTaskLine(`- [ ] ${body}`, { now: NOW })!;

describe("no word is lost", () => {
  it("keeps a word it does not know, and still reads the labels around it", () => {
    const t = task("Plan est:3h @bob estimate:3h #spec");
    expect(t.text).toBe("Plan est:3h estimate:3h");
    expect([t.owners, t.tags, t.links]).toEqual([["bob"], ["spec"], []]);
  });

  it("keeps a written field such as [estimate:: 3h] whole", () => {
    const t = task("U10 est e @bob [estimate:: 3h]");
    expect(t.text).toBe("U10 est e @bob [estimate:: 3h]");
    expect(t.owners).toEqual([]);
  });

  it("the page shows the same words as the panel and the command", () => {
    const lines = [
      "Write the spec @alice due:2026-12-20 ~3h !high #spec",
      "Plan est:3h @bob",
      "Order the seeds @sam !high ~2026-12-20 #shop",
      "U10 est e @bob [estimate:: 3h]",
      "Reply to @support about invoice :: @alice !p1 ~2026-04-30 ::",
      "Fix it :: @alice odd !p1",
      "Email @team about #launch now",
    ];
    for (const line of lines) expect(visibleTaskText(line), line).toBe(task(line).text);
    // The words the page used to hide.
    expect(visibleTaskText(lines[0]!)).toBe("Write the spec @alice due:2026-12-20 ~3h");
  });

  it("a fence keeps a word that is no label, and a closing :: is no word", () => {
    expect(task("Reply to @support :: @alice !p1 ~2026-04-30 ::")).toMatchObject({ text: "Reply to @support", owners: ["alice"], priority: "p1", diagnostics: [] });
    const odd = task("Fix it :: @alice odd !p1");
    expect(odd.text).toBe("Fix it odd");
    expect(odd.diagnostics.map((d) => d.message)).toEqual(["odd after :: is not a label, so it stays in the text."]);
  });

  it("the real labels read as before", () => {
    const t = task("Do it @alice @bob !p1 ~2026-05-10 ^2026-04-23 #backend &2h %60 $1200 (launch) .work *q3-goal every:weekly ^task-do-it after:task-a related:task-b +2026-04-01 gh:acme/site#42");
    expect(t).toMatchObject({ text: "Do it", owners: ["bob", "alice"], priority: "p1", tags: ["backend"], project: "launch", area: "work", goal: "q3-goal", percent: 60, stableId: "task-do-it", created: "2026-04-01", diagnostics: [] });
    expect([t.due?.iso, t.start?.iso, t.estimate?.display, t.cost?.amount, t.recurrence?.display, t.links[0]?.kind]).toEqual(["2026-05-10", "2026-04-23", "2h", 1200, "weekly", "github-pr"]);
    expect(t.dependencies.map((d) => d.relation).sort()).toEqual(["after", "related"]);
  });
});

describe("a label written wrong is told in words", () => {
  const told = (body: string): string[] => task(body).diagnostics.map((d) => d.message);
  it("names the right way when it is quite sure", () => {
    expect(told("T1 spec @alice due:2026-12-20 ~3h !high #spec")).toEqual([
      "due:2026-12-20 is not read as a due date. Write it as ~2026-12-20 at the end of the line.",
      "~3h is not a date, so it is no due date. An estimate is written &3h.",
    ]);
    expect(told("Plan est:3h")).toEqual(["est:3h is not read as an estimate. Write it as &3h at the end of the line."]);
    expect(told("U10 [estimate:: 3h]")).toEqual(["[estimate:: 3h] is not read as an estimate. Write it as &3h at the end of the line."]);
    expect(told("Ship !high now")[0]).toMatch(/^!high stays in the text and is no priority/);
    expect(told("Ship it !p7")).toEqual(["!p7 is no priority. Priorities are !p0 (the most urgent) to !p3."]);
  });
  it("says nothing about plain words", () => {
    for (const body of ["Fix it !important", "Email @team about #launch now", "Cost ~5 people", "Read 2^n notes", "Note: see docs:intro", "Rate \\@3 stars", "Do it @alice !p1 ~2026-12-20"]) {
      expect(told(body), body).toEqual([]);
    }
  });
});

describe("letters of every language", () => {
  const nfd = "Ünïcødé".normalize("NFD");
  it("reads owners and tags with accents, in either form", () => {
    expect(task(`Plan @${nfd} #café ~2026-12-30`)).toMatchObject({ text: "Plan", owners: ["Ünïcødé"], tags: ["café"] });
    expect(task(`Plan #${"café".normalize("NFD")}`).tags).toEqual(["café"]);
  });
  it("filters on them, in either form", () => {
    const tasks = [task(`Plan @${nfd} #café`), task("Other @bob")];
    for (const filter of ["owner=Ünïcødé", `owner=${nfd}`, `tag=${"café".normalize("NFD")}`, "mentions:Ünïcødé", 'text:"plan"']) {
      expect(filterProblems(filter), filter).toEqual([]);
      expect(filterTasks(tasks, filter).map((t) => t.text), filter).toEqual(["Plan"]);
    }
  });
});

describe("the one list of labels", () => {
  it("each label as written is read into its field, and its filter finds it", () => {
    for (const label of TASK_LABELS) {
      const t = task(`Do it ${label.write}`);
      expect(t.text, label.write).toBe("Do it");
      expect(t.diagnostics, label.write).toEqual([]);
      const filter = label.filter;
      expect(filterProblems(filter), filter).toEqual([]);
      const universe = [t, task("Other ^task-ship")];
      if (label.field !== "id") expect(filterTasks([t], filter, { now: NOW, allTasks: universe }).length, filter).toBe(1);
    }
  });

  it("--json carries every field a filter can use", () => {
    const file = tasksIn({ path: "/w/PLAN.md", relPath: "PLAN.md", text: "- [ ] Do it @alice ^2026-04-23 &2h %60 $1200 .work *q3-goal every:weekly after:task-a related:task-b +2026-04-01 =2026-04-19\n- [ ] Plan est:3h" });
    const [done, plan] = findTasks([file], {});
    expect(done).toMatchObject({ estimate: "2h", start: "2026-04-23", percent: 60, cost: "1200", area: "work", goal: "q3-goal", recurrence: "weekly", created: "2026-04-01", completed: "2026-04-19", after: ["task-a"], related: ["task-b"], problems: [] });
    expect(plan).toMatchObject({ text: "Plan est:3h", estimate: null, problems: ["est:3h is not read as an estimate. Write it as &3h at the end of the line."] });
    expect(findTasks([file], { filter: "estimate>1h" }).map((t) => t.text)).toEqual(["Do it"]);
  });
});

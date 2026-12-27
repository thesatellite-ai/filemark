import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTaskLine } from "@filemark/tasks";
import { allCommands } from "../src/cli/commands";
import { guides } from "../src/cli/skill";
import { FEATURES } from "../src/shared/features";

// The guides and the feature texts show task syntax and quote what commands
// print. Both are checked here against the real parser and the real output.

const guideText = guides(allCommands).map((g) => g.body).join("\n");

function task(line: string) {
  const t = parseTaskLine(line, { now: new Date("2026-12-01T12:00:00Z") });
  assert.ok(t, `not a task line: ${line}`);
  return t;
}

test("every task word a feature shows is read as that field", () => {
  const words = FEATURES.flatMap((f) => [...f.text.matchAll(/\(([@#!~^][^\s)]+)\)/g)].map((m) => m[1]!));
  assert.ok(words.length >= 4, "the tick feature shows owner, tag, priority and due");
  for (const w of words) {
    const t = task(`- [ ] Do it ${w}`);
    assert.equal(t.text, "Do it", `${w} stays in the text`);
    assert.deepEqual(t.links, [], `${w} is read as a link`);
    assert.deepEqual(t.diagnostics, [], `${w} is not understood`);
  }
  for (const f of FEATURES) assert.doesNotMatch(f.text, /\b(due|start):\d/, `${f.id} shows a date the parser takes for a link`);
});

test("every task line in the guides parses into the fields they name", () => {
  const lines = [...guideText.matchAll(/`(- \[.\] [^`]+)`/g)].map((m) => m[1]!);
  assert.ok(lines.length >= 1);
  for (const line of lines) {
    const t = task(line);
    assert.deepEqual(t.links, [], line);
    assert.deepEqual(t.diagnostics, [], line);
    assert.doesNotMatch(t.text, /[@!~(#]/, `${line}: a word stayed in the text`);
  }
  const t = task("- [ ] Write the intro @alice !p1 ~2026-12-20 (site)");
  assert.deepEqual([t.owners, t.priority, t.due?.iso, t.project], [["alice"], "p1", "2026-12-20", "site"]);
  assert.match(guideText, /`- \[ \] Write the intro @alice !p1 ~2026-12-20 \(site\)`/);
  for (const [alias, p] of [["!high", "p0"], ["!med", "p1"], ["!low", "p2"]] as const) assert.equal(task(`- [ ] X ${alias}`).priority, p);
  for (const d of ["~today", "~+3d"]) assert.ok(task(`- [ ] X ${d}`).due?.iso, d);
  // The guide warns that due:DATE is no due date: keep that true. The word
  // stays in the text, and the task says how to write it.
  const wrong = task("- [ ] X due:2026-12-20");
  assert.equal(wrong.due, undefined);
  assert.equal(wrong.text, "X due:2026-12-20");
  assert.match(wrong.diagnostics[0]!.message, /Write it as ~2026-12-20/);
});

function render(name: string, data: unknown): string {
  const spec = allCommands.find((c) => c.name === name);
  assert.ok(spec?.render, name);
  return String(spec.render(data as never));
}

test("the output the guides quote is what the commands print", () => {
  const link = (kind: string, path: string, heading?: string) => ({ line: 3, href: "x", label: "x", kind, path, project: null, target: heading ? { heading } : {}, choices: [] });
  const fileLinks = render("file links", { path: "docs/PLAN.md", links: [link("broken", "docs/GONE.md"), link("missing-heading", "docs/API.md", "auth")] });
  const check = render("links check", {
    project: "Site", documents: 2, links: 4, brokenCount: 2,
    broken: [
      { path: "docs/PLAN.md", line: 3, href: "GONE.md", kind: "missing-file", looked: "docs/GONE.md" },
      { path: "docs/PLAN.md", line: 4, href: "API.md#auth", kind: "missing-heading", looked: "docs/API.md", heading: "auth" },
    ],
  });
  const side = render("side show", {
    project: "Site", split: true, active: "left", leftShare: 50, hidden: null, together: false,
    left: { tabs: ["docs/PLAN.md"], active: "docs/PLAN.md", view: "raw" },
    right: { tabs: ["docs/API.md"], active: "docs/API.md", view: "github" },
  });
  const opened = render("open", { path: "docs/PLAN.md", project: "Site", shown: true, missed: { line: 999, lines: 49 } });
  const added = render("tab add", { project: "Site", group: { id: "g2", name: "Design", number: 2, locked: true, shown: true, tabs: 1 }, tabs: [{ path: "docs/A.md", active: true, pinned: false, preview: false }], unsaved: true });
  // [what the guide quotes, with PATH and #x, then the same text with the data]
  const quotes: Array<[string, string, string]> = [
    ["`BROKEN, looked for PATH`", "BROKEN, looked for docs/GONE.md", fileLinks],
    ["`MISSING HEADING #x in PATH`", "MISSING HEADING #auth in docs/API.md", fileLinks],
    ["`looked for PATH`", "looked for docs/GONE.md", check],
    ["`no heading #x in PATH`", "no heading #auth in docs/API.md", check],
    ["`(raw view)`", "(raw view)", side],
    ["`(github view)`", "(github view)", side],
    ["`Not saved`", "Not saved: Design is locked", added],
    ["`Line 999 is not in the file, which has 49 lines`", "Line 999 is not in the file, which has 49 lines", opened],
  ];
  for (const [quote, printed, out] of quotes) {
    assert.ok(guideText.includes(quote), `the guides no longer quote ${quote}`);
    assert.ok(out.includes(printed), `${quote}: the command prints\n${out}`);
  }
});

import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answerOffline } from "../src/cli/offline";
import { parseCommandLine } from "../src/cli/parse";
import { reviewCommands } from "../src/cli/commands/review";
import { checkText } from "../src/main/check/rules";
import { AppState } from "../src/main/state";
import { COMPONENTS } from "../src/shared/components";
import type { CheckAnswer } from "../src/shared/requests/review";
import { DRAWS_NO_CHILDREN } from "../../../packages/mdx-viewer/src/rehypeUnclosedTags";

void testHome;
const T = "```";
const faults = (...lines: string[]): [number, string][] => checkText(lines.join("\n")).faults.map((f) => [f.line, f.rule]);
const CALLOUT = '<Callout title="T">';

test("blocks that show wrong are found, at their line", () => {
  assert.deepEqual(faults("# A", "", CALLOUT, "", "text"), [[3, "block"]], "not closed");
  assert.deepEqual(faults("a", "", "</Callout>"), [[3, "block"]], "closes nothing");
  assert.deepEqual(faults('<Calout title="T">', "", "x", "", "</Calout>"), [[1, "block"]], "unknown");
  assert.deepEqual(faults('<Callout type="tip"', '  title="T">', "", "x", "", "</Callout>"), [[1, "block"]], "tag over two lines");
  assert.deepEqual(faults(CALLOUT, "**bold**", "", "</Callout>"), [[1, "block"]], "no empty line after the tag");
  assert.deepEqual(faults("Some text", CALLOUT, "", "x", "", "</Callout>"), [[2, "block"]], "no empty line before the tag");
  assert.deepEqual(faults(CALLOUT, "", "- one", "</Callout>", "", "after"), [[4, "block"]], "closing tag under a list");
  assert.deepEqual(faults("<Tabs>", "", '<Tab label="a">', "", "x", "", "</Tabs>"), [[3, "block"]], "the inner one is not closed");
});

test("HTML's own tags left open are found, those HTML lets you leave open are not", () => {
  assert.deepEqual(faults("<details><summary>More</summary>", "", "hidden text"), [[1, "block"]], "details");
  assert.deepEqual(faults("Press <b>here", "", "more"), [[1, "block"]], "bold");
  assert.deepEqual(faults('<div align="center">', "", "text"), [[1, "block"]], "a box with something on it");
  assert.deepEqual(faults("<B>x</b> and more"), [], "any capitals");
  const fine: Record<string, string[]> = {
    "closed": ["<details>", "<summary>More</summary>", "", "x", "", "</details>"],
    "may stay open": ["<ul><li>one<li>two</ul>", "", "<p>text", "", "a<br>b <img src='x.png'> <hr> <input>", "", "<table><tr><td>a<td>b</table>"],
    "a plain box": ["<div>", "", "text"],
    "nested": ["<details><details>", "", "x", "</details></details>"],
    "in code": ["`<details>`", "", T, "<details>", T],
    "svg shapes": ["<svg><g><path d='M0'><rect></svg>"],
  };
  for (const [name, lines] of Object.entries(fine)) assert.deepEqual(faults(...lines), [], name);
});

test("tables, code, front matter", () => {
  assert.deepEqual(faults("| a | b |", "|---|", "| 1 | 2 |"), [[2, "table"]]);
  assert.deepEqual(faults("| a | b |", "|---|---|", "| 1 | `x|y` |"), [[3, "table"]]);
  assert.deepEqual(faults("text", "", `${T}js`, "let a", "", "more"), [[3, "code"]]);
  assert.deepEqual(faults("---", "title: [a", "---", "", "text"), [[2, "frontmatter"]]);
  assert.deepEqual(faults("---", "title: a", "", "text"), [[1, "frontmatter"]]);
});

test("what works is no problem", () => {
  const fine: Record<string, string[]> = {
    "a tag in code": ["`<Callout>` and", "", T, "<Callout>", T],
    "a tag in a comment": ["<!-- <Callout> -->", "", "<!--", "</Tab>", "-->"],
    "an escaped tag": ["\\<Callout> is a component"],
    "generics in text": ["Promise<String> and Map<Step, Item>"],
    "a place to fill in": ["<Name> goes here", "", "<YourToken>"],
    "plain text under the tag": [CALLOUT, "plain text", "</Callout>"],
    "closing tag under text": [CALLOUT, "", "**x**", "</Callout>"],
    "closing tag under a table": [CALLOUT, "", "| a |", "|---|", "| 1 |", "</Callout>"],
    "in a line": ['A <Badge tone="warn">beta</Badge> thing'],
    "self closed over lines": ["<TaskStats md", '  cols="3" />', "", "after"],
    "inside another block": ["<Stats>", "  <Stat", '    title="A" value="1" />', "</Stats>"],
    "data": ["<Heatmap>", "day,commits", "2026-01-04,3", "</Heatmap>", "", "<FileTree>", "src/", "  - a.ts", "</FileTree>"],
    "a component of another program": ["import { Widget } from './w'", "", "<Widget>", "", "</Widget>"],
    "a line that divides": ["---", "", "Note: text", "", "---", "", "more"],
    "escaped pipe": ["| a | b |", "|---|---|", "| 1 | `x\\|y` |"],
    "fewer cells": ["| a | b |", "|---|---|", "| 1 |"],
    "a longer fence": [`${T}\`md`, T, "x", T, `${T}\``, "", "after"],
    "a fence in a list": ["- one", "", `  ${T}js`, "  a", `  ${T}`, "- two"],
    "in a list": ["- item", "", `  ${CALLOUT}`, "", "  **x**", "", "  </Callout>"],
    "an empty line between": [CALLOUT, "", "- one", "", "</Callout>"],
  };
  for (const [name, lines] of Object.entries(fine)) assert.deepEqual(faults(...lines), [], name);
});

test("the list of components is the viewer's", () => {
  const viewer = readFileSync(join(process.cwd(), "../../packages/mdx-viewer/src/MDXViewer.tsx"), "utf8");
  const from = viewer.lastIndexOf("\n", viewer.indexOf("callout: Callout,"));
  const drawn = [...viewer.slice(from, viewer.indexOf("code: ({", from)).matchAll(/^ {8}([a-z][a-z0-9]*): /gm)].map((m) => m[1]!).filter((n) => n !== "iframe");
  assert.deepEqual(COMPONENTS.map((n) => n.toLowerCase()).sort(), drawn.sort());
  for (const name of DRAWS_NO_CHILDREN) assert.ok(COMPONENTS.some((c) => c.toLowerCase() === name), name);
});

test("filemark check with the app closed: links, pictures, diagrams, tasks; exit code", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-check-")));
  const site = join(root, "site");
  mkdirSync(join(site, "docs"), { recursive: true });
  const write = (rel: string, ...lines: string[]): void => writeFileSync(join(site, rel), lines.join("\n"));
  write("shot.png", "x");
  write("docs/good.md", "# Good", "", "[a](bad.md#here) ![p](../shot.png)", "", `${T}mermaid`, "graph TD", "  A --> B", T, "", "- [ ] One ^task-one", "- [ ] Two after:task-one");
  write("docs/bad.md", "---", "title: Bad", "---", "## Here", "[x](none.md)", "[y](good.md#nowhere)", "![p](none.png)", "", `${T}mermaid`, "graph TD", "  A --> --> B", T, "", "- [ ] A ^task-one", "- [ ] B ^task-one", "- [ ] C after:task-none", "", "<!-- [gone](nothing.md) -->", "- [ ] D due:2026-12-20 @alice", "- [ ] E !important");
  write("docs/big.md", "# Big", "x".repeat(16 * 1024 * 1024));
  const state = new AppState(join(root, "home"));
  state.addProject([site], "Site");
  state.settings.close();
  const spec = reviewCommands.find((c) => c.name === "check")!;
  const run = async (...words: string[]): Promise<CheckAnswer> => {
    const parsed = parseCommandLine(["check", ...words]);
    assert.equal(parsed.kind === "request" && parsed.runs, "reads");
    const answer = await answerOffline((parsed as Extract<typeof parsed, { kind: "request" }>).request, join(root, "home"));
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.data as CheckAnswer;
  };
  const good = await run(join(site, "docs/good.md"));
  assert.deepEqual(good.problems, []);
  assert.equal(good.diagrams, 1);
  assert.equal(spec.exitCode!(good as never), 0);
  const all = await run("--project", "Site");
  assert.deepEqual(all.problems.map((p) => [p.path.slice(site.length + 1), p.line, p.rule]), [
    ["docs/bad.md", 5, "link"],
    ["docs/bad.md", 6, "heading"],
    ["docs/bad.md", 7, "picture"],
    ["docs/bad.md", 11, "diagram"],
    ["docs/bad.md", 15, "task"],
    ["docs/bad.md", 16, "task"],
    ["docs/bad.md", 19, "task"],
  ]);
  assert.match(all.problems.at(-1)!.message, /due:2026-12-20 is not read as a due date\. Write it as ~2026-12-20/);
  assert.equal(spec.exitCode!(all as never), 1);
  assert.equal((await run(join(site, "docs"))).documents, 2);
  // Over 16 MB: named as skipped, and no all-clear.
  const big = await run(join(site, "docs/big.md"));
  assert.deepEqual([big.documents, big.problemCount, big.skipped.map((s) => s.path.slice(site.length + 1))], [0, 0, ["docs/big.md"]]);
  assert.match(big.skipped[0]!.reason, /16\.0 MB, over the 16 MB/);
  assert.equal(spec.exitCode!(big as never), 1);
  assert.match(String(spec.render!(big as never)), /Not checked: .*big\.md, 16\.0 MB/);
  // tasks: a note names the file it skipped; asked for alone, it is an error.
  const ask = async (...words: string[]) => {
    const parsed = parseCommandLine(["tasks", ...words]) as Extract<ReturnType<typeof parseCommandLine>, { kind: "request" }>;
    return answerOffline(parsed.request, join(root, "home"));
  };
  const listed = await ask("Site");
  assert.ok(listed.ok);
  assert.equal(listed.notes?.length, 1);
  assert.match(listed.notes![0]!, /^Not read: .*docs\/big\.md, 16\.0 MB, over the 16 MB Filemark reads\.$/);
  const alone = await ask("--file", join(site, "docs/big.md"));
  assert.ok(!alone.ok && alone.error.code === "not_supported" && /big\.md, 16\.0 MB[^]*not listed/.test(alone.error.message), JSON.stringify(alone));
});

test("a 10 MB document is checked, searched and found in, and its tasks are listed", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-ten-")));
  const site = join(root, "site");
  mkdirSync(site, { recursive: true });
  // Just over 10 MB, as the 10 MB sample is, with what is asked for at the far end.
  const filler = Array.from({ length: 11 * 1024 }, (_, i) => `Line ${i} ${"words ".repeat(160)}`).join("\n");
  writeFileSync(join(site, "ten.md"), `# Ten\n\n${filler}\n\n[far](none.md)\n\n- [ ] Far task FARTASK\n\nFARNEEDLE at the end\n`);
  writeFileSync(join(site, "huge.md"), `# Huge\n\n${"x".repeat(16 * 1024 * 1024)}\nFARNEEDLE\n`);
  const state = new AppState(join(root, "home"));
  state.addProject([site], "Site");
  state.settings.close();
  const ask = async (...words: string[]) => {
    const parsed = parseCommandLine(words) as Extract<ReturnType<typeof parseCommandLine>, { kind: "request" }>;
    return answerOffline(parsed.request, join(root, "home"));
  };
  const ten = join(site, "ten.md");
  const checked = await ask("check", ten);
  assert.ok(checked.ok, JSON.stringify(checked));
  const check = checked.data as CheckAnswer;
  assert.deepEqual([check.documents, check.skipped, check.problems.map((p) => p.rule)], [1, [], ["link"]]);
  const tasks = await ask("tasks", "--file", ten);
  assert.ok(tasks.ok, JSON.stringify(tasks));
  assert.deepEqual((tasks.data as { text: string }[]).map((t) => t.text), ["Far task FARTASK"]);
  const found = await ask("find", ten, "FARNEEDLE");
  assert.ok(found.ok, JSON.stringify(found));
  assert.equal((found.data as { count: number }).count, 1);
  const searched = await ask("search", "FARNEEDLE", "--project", "Site");
  assert.ok(searched.ok, JSON.stringify(searched));
  const hits = searched.data as { hits: { path: string }[]; skipped: string[] };
  assert.deepEqual([hits.hits.map((h) => h.path), hits.skipped], [[ten], [join(site, "huge.md")]]);
  // Too large is not "not found".
  const huge = await ask("find", join(site, "huge.md"), "FARNEEDLE");
  assert.ok(!huge.ok && huge.error.code === "not_supported" && /16\.0 MB, over the 16 MB/.test(huge.error.message), JSON.stringify(huge));
});

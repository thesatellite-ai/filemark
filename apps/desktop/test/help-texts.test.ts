import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { commandHelp } from "../src/cli/help";
import { TASK_LABELS, taskLabelTable } from "@filemark/tasks/pure";

const help = (name: string): string => commandHelp(allCommands.find((c) => c.name === name)!);
const file = (rel: string): string => readFileSync(join(process.cwd(), rel), "utf8");

// What an agent that never saw Filemark has to be told, where it looks for it.

test("tasks: how one is finished, what a tick does, and which priority is the highest", () => {
  const texts = { help: help("tasks"), guide: file("../../docs/guides/tasks-notes-and-revisions.md"), playbook: file("src/cli/skill/playbooks/find-and-read.md") };
  for (const [name, text] of Object.entries(texts)) {
    assert.match(text, /\[ \][^]{0,40}\[x\]/, `${name}: finish`);
    assert.match(text, /most urgent|highest/, `${name}: scale`);
    assert.match(text, /!high/, name);
  }
});

test("tasks: how to write every label a filter can use, from the one list", () => {
  for (const rel of ["../../docs/guides/tasks-notes-and-revisions.md", "src/cli/skill/playbooks/find-and-read.md"]) assert.ok(file(rel).includes(taskLabelTable()), `${rel} has the table of taskLabelTable()`);
  const text = help("tasks");
  for (const l of TASK_LABELS) assert.ok(text.includes(`${l.field} ${l.write}`), `help tasks: ${l.field}`);
  assert.match(text, /est:3h, stays in the text/);
});

test("rename and move: links change only when asked", () => {
  for (const name of ["file rename", "file move"]) assert.match(help(name), /links only with --update-links[^]*links update FROM TO/, name);
  assert.match(file("src/cli/skill/SKILL.md"), /Links in other documents do not[^]{0,80}--update-links/);
  assert.match(file("../../docs/guides/links.md"), /only with `--update-links`/);
});

test("open and the file commands: how to name a file of a folder from GitHub", () => {
  for (const name of ["open", "file text", "file headings", "changes show", "revision list"]) assert.match(help(name), /sidebar/, name);
  assert.match(help("open"), /GitHub/);
});

test("the window: the theme is in the Appearance menu", () => {
  for (const rel of ["../../docs/guides/drive-the-window.md", "src/cli/skill/playbooks/drive-the-window.md"]) {
    const text = file(rel);
    assert.match(text, /Appearance/, rel);
    assert.match(text, /--hover/, rel);
    assert.ok(!/ui select \S+ Dark/.test(text), rel);
  }
});

test("pages lay themselves out by their own column, not by the window", () => {
  // Beside a file, a sidebar and a search panel the column is far narrower than the window.
  for (const rel of ["../chrome-ext/src/options/OptionsApp.tsx", "../chrome-ext/src/app/revision/DiffPane.tsx", "src/renderer/src/HelpPage.tsx", "src/renderer/src/pages.tsx", "src/renderer/src/review/ChangesTab.tsx", "src/renderer/src/review/CheckPage.tsx", "src/renderer/src/review/NeedsPage.tsx", "src/renderer/src/review/ReviewBar.tsx"]) {
    assert.deepEqual(file(rel).match(/(?<![\w@-])(?:max-)?(?:sm|md|lg|xl):[a-z-]+/g) ?? [], [], rel);
  }
});

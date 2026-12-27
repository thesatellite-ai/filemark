import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { skillsCommands } from "../src/cli/commands/skills";
import { guides, SKILL_NAME, splitFrontmatter } from "../src/cli/skill";
import { CommandFailed } from "../src/cli/args";
import { commandLines, problemWith } from "./commandLines";
import skillFile from "../src/cli/skill/SKILL.md?raw";

const all = guides(allCommands);

test("every command line in the guides parses", () => {
  const problems: string[] = [];
  let checked = 0;
  for (const guide of all) {
    if (guide.name === "cli") continue; // Made from the examples, checked below.
    for (const line of commandLines(guide.body)) {
      const problem = problemWith(line);
      if (problem) problems.push(`${guide.name}: "${line}": ${problem}`);
      checked++;
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(checked > 40, `only ${checked} command lines found; did the guides lose their examples?`);
});

// test/cli.test.ts checks that every example parses as its command and that each
// command has a summary, output and two examples. The reference also prints these.
test("every argument and option is explained, and no example is there twice", () => {
  const problems: string[] = [];
  for (const spec of allCommands) {
    if (new Set(spec.examples).size !== spec.examples.length) problems.push(`${spec.name}: the same example twice`);
    for (const arg of spec.args ?? []) if (!arg.summary.trim()) problems.push(`${spec.name}: ${arg.name} is not explained`);
    for (const [name, option] of Object.entries(spec.options ?? {})) if (!option.summary.trim()) problems.push(`${spec.name}: --${name} is not explained`);
  }
  assert.deepEqual(problems, []);
});

test("the skill lists core, cli and the playbooks", () => {
  assert.deepEqual(
    all.map((g) => g.name),
    ["core", "cli", "show-a-document", "set-up-a-project", "review-with-notes", "ask-for-review", "find-and-read", "change-settings", "drive-the-window"],
  );
  for (const guide of all) {
    assert.ok(guide.description.length > 20, `${guide.name} says when to use it`);
    assert.match(guide.body, /^# /, `${guide.name} starts with its title, not frontmatter`);
  }
  const { fields } = splitFrontmatter(skillFile);
  assert.equal(fields.name, SKILL_NAME);
  // The document-writing skill is called "filemark"; this one must not take its work.
  assert.match(fields.description!, /Not for writing/);
  // Every agent session carries the description: keep it short, and a plain YAML
  // value (no ": " or " #", no quote or other sign first), so any reader parses it.
  assert.ok(fields.description!.length <= 400, `description is ${fields.description!.length} characters`);
  assert.ok(!/: | #/.test(fields.description!) && /^[A-Za-z]/.test(fields.description!), "description is not a plain YAML value");
  assert.match(skillFile, /^---\nname: filemark-desktop\ndescription: [^\n]+\n---\n/, "SKILL.md starts with exactly name and description");
});

test("links between the guides lead to files of the skill folder", () => {
  const paths = new Set(all.map((g) => g.path));
  for (const guide of all) {
    for (const [, target] of guide.body.matchAll(/\]\(([^)#]+)(?:#[^)]*)?\)/g)) {
      if (/^[a-z]+:/.test(target!)) continue;
      const resolved = posix.normalize(posix.join(posix.dirname(guide.path), target!));
      assert.ok(paths.has(resolved), `${guide.name} links to ${target}, which is not in the skill folder`);
    }
    // Every playbook link also names the command that prints it.
    for (const [, name] of guide.body.matchAll(/\]\(playbooks\/([a-z-]+)\.md\)/g)) assert.ok(all.some((g) => g.name === name));
  }
});

test("the command reference covers every command", () => {
  const cli = all.find((g) => g.name === "cli")!.body;
  for (const spec of allCommands) {
    assert.ok(cli.includes(`\n### ${spec.name}\n`), `cli has no section for ${spec.name}`);
    for (const example of spec.examples) assert.ok(cli.includes(`\n${example}\n`), `cli misses the example "${example}"`);
  }
});

test("skills get answers by name and lists the names when it is wrong", () => {
  const get = skillsCommands.find((c) => c.name === "skills get")!;
  const core = get.local!({ args: ["core"], options: {} }) as { name: string; body: string };
  assert.equal(core.name, "core");
  assert.match(core.body, /^# Filemark Desktop/);
  assert.throws(
    () => get.local!({ args: ["show-a-doc"], options: {} }),
    (err) => err instanceof CommandFailed && err.code === "not_found" && /Did you mean "show-a-document"\?.*core, cli, show-a-document/.test(err.message),
  );
  const list = skillsCommands.find((c) => c.name === "skills list")!;
  assert.match(list.render(list.local!({ args: [], options: {} }) as never), /Playbooks\n {2}show-a-document/);
});

test("the core guide says that every command with the word PROJECT takes --project too", () => {
  const row = skillFile.split("\n").find((l) => l.startsWith("| PROJECT |"))!;
  assert.match(row, /takes `--project PROJECT`; where the help shows PROJECT as a word.*both ways work/);
  for (const c of allCommands.filter((c) => c.args?.some((a) => a.name === "PROJECT"))) assert.ok(c.options?.project, c.name);
});

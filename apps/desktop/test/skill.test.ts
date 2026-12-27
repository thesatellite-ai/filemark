import assert from "node:assert/strict";
import { posix } from "node:path";
import { test } from "node:test";
import { CommandFailed } from "../src/cli/args";
import { allCommands } from "../src/cli/commands";
import { skillsCommands } from "../src/cli/commands/skills";
import { parseCommandLine, UsageError } from "../src/cli/parse";
import { guides, SKILL_NAME, splitFrontmatter } from "../src/cli/skill";
import skillFile from "../src/cli/skill/SKILL.md?raw";

const all = guides(allCommands);

/** Shell words, with quotes taken off. Stops at a pipe or the next command. */
function shellWords(line: string): string[] {
  const words: string[] = [];
  for (const [, double, single, plain] of line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) {
    if (plain !== undefined && ["|", "&&", "||", ";", ">", "2>&1"].includes(plain)) break;
    words.push(double !== undefined ? double.replace(/\\(.)/g, "$1") : (single ?? plain!));
  }
  return words;
}

/** Every `filemark …` the text tells a reader to type: code block lines and code spans. */
function commandLines(markdown: string): string[] {
  const lines: string[] = [];
  for (const [, body] of markdown.matchAll(/```(?:bash|sh)?\n([^]*?)```/g)) {
    lines.push(...body!.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("filemark ")));
  }
  const prose = markdown.replace(/```[^]*?```/g, "");
  for (const [, span] of prose.matchAll(/`(filemark [^`]+)`/g)) lines.push(span!);
  return lines;
}

/** Why the line does not fit a real command, or null when it does. */
function problemWith(line: string): string | null {
  const words = shellWords(line).slice(1);
  try {
    const parsed = parseCommandLine(words);
    // Text answers are help, the version, or a command group's list.
    const asksHelp = words.includes("help") || words.includes("--help") || words.includes("-h");
    return parsed.kind === "text" && !asksHelp ? "not a command" : null;
  } catch (err) {
    if (err instanceof UsageError || err instanceof CommandFailed) return err.message;
    throw err;
  }
}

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
    ["core", "cli", "show-a-document", "set-up-a-project", "review-with-notes", "find-and-read", "change-settings"],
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

test("the core guide names exactly the commands that take PROJECT as a plain word", () => {
  const row = skillFile.split("\n").find((l) => l.startsWith("| PROJECT |"))!;
  const part = /A plain word only for (.*?); the others/.exec(row)![1]!;
  const named = [...part.matchAll(/`([^`]+)`/g)].flatMap(([, n]) => {
    const [head, list] = n!.split(" ");
    return list?.includes("/") ? list.split("/").map((w) => `${head} ${w}`) : [n!];
  });
  // Window tools for people (reload, devtools) are left out of the guide on purpose.
  const plain = allCommands.filter((c) => c.args?.some((a) => a.name === "PROJECT") && !c.name.startsWith("window ")).map((c) => c.name);
  assert.deepEqual([...named].sort(), [...plain].sort());
});

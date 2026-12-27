import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { answerOffline } from "../src/cli/offline";
import { parseCommandLine } from "../src/cli/parse";
import { AppState } from "../src/main/state";

// Filemark could not be closed: a program asked `project list` in a loop and
// every command started the app again. A command that only reads must never
// start it: with the app closed it is answered from the stored files.

/** Shell words of an example, quotes taken off, without the leading "filemark". */
function words(line: string): string[] {
  const out: string[] = [];
  for (const [, double, single, plain] of line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) out.push(double ?? single ?? plain!);
  return out.slice(1);
}

/** Every file under a folder with a hash of its content. */
function snapshot(dir: string, into = new Map<string, string>()): Map<string, string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) snapshot(path, into);
    else into.set(path, createHash("sha1").update(readFileSync(path)).digest("hex"));
  }
  return into;
}


// One made-up project; the tests run inside its folder, as a user would.
const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-runs-")));
const home = join(root, "home");
const site = join(root, "site");
mkdirSync(join(site, "docs"), { recursive: true });
mkdirSync(join(site, "notes"), { recursive: true });
const plan = "# Plan\n\n## Build order\n\n- [ ] Write the intro @alice !p1 ~2026-12-20\n\nSee [the guide](./guide.md) and [setup](./setup.md#install).\n";
for (const name of ["guide", "setup", "PLAN", "API"]) writeFileSync(join(site, "docs", `${name}.md`), name === "PLAN" ? plan : `# ${name}\n\n## Install\n\nTODO ${name}\n`);
writeFileSync(join(site, "notes", "today.md"), "# Today\n");
const state = new AppState(home);
state.addProject([site], "site");
state.settings.close();
process.chdir(site);

test("every command says what it needs from the app", () => {
  for (const spec of allCommands) {
    assert.ok(["reads", "window", "starts"].includes(spec.runs), `${spec.name} has no runs`);
    for (const option of spec.startsWith ?? []) {
      assert.equal(spec.runs, "reads", `${spec.name}: startsWith is for reading commands`);
      assert.ok(spec.options?.[option], `${spec.name}: --${option} is not one of its options`);
    }
  }
  const named = (runs: string) => allCommands.filter((c) => c.runs === runs).map((c) => c.name);
  for (const name of ["project list", "tab list", "group list", "files", "search", "tasks", "settings get", "status", "app quit"]) assert.ok(named("reads").includes(name), name);
  for (const name of ["view show", "commands", "note list"]) assert.ok(named("window").includes(name), name);
  for (const name of ["open", "project open", "run", "app start"]) assert.ok(named("starts").includes(name), name);
});

test("a reading command asks only to read, unless an option shows something", () => {
  for (const spec of allCommands.filter((c) => c.runs === "reads")) {
    for (const example of spec.examples) {
      const parsed = parseCommandLine(words(example));
      if (parsed.kind !== "request") continue;
      const shows = (spec.startsWith ?? []).some((o) => words(example).includes(`--${o}`));
      assert.equal(parsed.runs, shows ? "starts" : "reads", example);
    }
  }
  const shown = parseCommandLine(["search", "TODO", "--show"]);
  assert.equal(shown.kind === "request" && shown.runs, "starts");
});

test("with the app closed, every reading example is answered from disk and nothing on disk changes", async () => {
  const before = snapshot(home);

  let asked = 0;
  const failures: string[] = [];
  const notFound: string[] = [];
  let answered = 0;
  {
    for (const spec of allCommands.filter((c) => c.runs === "reads" && !c.notRunning)) {
      for (const example of spec.examples) {
        const parsed = parseCommandLine(words(example));
        if (parsed.kind !== "request" || parsed.runs !== "reads") continue;
        asked++;
        const answer = await answerOffline(parsed.request, home);
        const failure = answer.ok ? "" : `${answer.error.code}: ${answer.error.message}`;
        // Wrong names in the examples may be not found; the app itself is never needed.
        if (answer.ok) answered++;
        else notFound.push(example);
        if (!answer.ok && !["not_found", "invalid", "ambiguous"].includes(answer.error.code)) failures.push(`${example}\n  ${failure}`);
      }
    }
  }
  assert.deepEqual(failures, []);
  // The rest name groups and revisions this project does not have.
  assert.ok(answered >= 45, `only ${answered} of ${asked} answered; not found: ${notFound.join(" | ")}`);
  assert.deepEqual(snapshot(home), before, "a reading command changed the stored files");
});

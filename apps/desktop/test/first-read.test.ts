import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { parseCommandLine } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { folderView } from "../src/main/edit/view";
import { FolderWatcher } from "../src/main/folderWatcher";
import { AppState } from "../src/main/state";
import type { AppWindow, WindowManager } from "../src/main/windows";
import type { CliRequest, Project } from "../src/shared/contract";

void testHome;
const T = "```";

// The window's own list of files is up to a second behind the disk. A command
// that reads must see an edit made a moment before it.

const watchers: FolderWatcher[] = [];
after(() => watchers.forEach((w) => w.close()));

/** A project whose window is open, with the real watcher and no page. */
async function openProject() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-first-")));
  const site = join(root, "site");
  mkdirSync(join(site, "docs"), { recursive: true });
  const at = (rel: string): string => join(site, rel);
  writeFileSync(at("docs/plan.md"), "# Plan\n\n- [ ] Water\n");
  writeFileSync(at("docs/old.md"), "# Old\n");
  const state = new AppState(join(root, "home"));
  const project = state.addProject([site], "Site");
  const watcher = new FolderWatcher(project.folders[0]!, () => {}, () => folderView(state, project.id, project.folders[0]!.id));
  watchers.push(watcher);
  await watcher.ready;
  const win = { project, watchers: new Map([[project.folders[0]!.id, watcher]]), snapshots: async () => [watcher.snapshot()] };
  let open = true;
  const windows = { all: () => [win], isOpen: () => open, forProject: (id: string) => (open && id === project.id ? win : undefined), focused: () => win, fileListeners: new Set(), updateTitle() {}, broadcast() {} };
  const commands = new Commands(state, windows as unknown as WindowManager);
  /** As typed in a terminal. */
  const run = async <T>(...argv: string[]): Promise<T> => {
    const parsed = parseCommandLine(argv);
    assert.equal(parsed.kind, "request", argv.join(" "));
    return (await commands.run((parsed as { request: CliRequest }).request)) as T;
  };
  /** From here on the project has no window; the answer opens it again. */
  const close = (): (() => void) => ((open = false), () => void (open = true));
  return { at, run, close, project: project as Project, win: win as unknown as AppWindow };
}

type Row = { path: string; line: number; status: string; text: string; rule: string };

test("each reading command sees an edit, a new file and a deleted one on its first run", async () => {
  const { at, run } = await openProject();
  const tasks = () => run<Row[]>("tasks", "Site");
  assert.deepEqual((await tasks()).map((t) => t.status), ["todo"]);

  writeFileSync(at("docs/plan.md"), "# Plan\n\n- [x] Water\n- [ ] Weed\n");
  assert.deepEqual((await tasks()).map((t) => [t.text, t.status]), [["Water", "done"], ["Weed", "todo"]], "tasks");
  writeFileSync(at("docs/plan.md"), "# Plan\n\n- [x] Water\n- [x] Weed\n");
  assert.deepEqual((await run<Row[]>("tasks", "--file", at("docs/plan.md"))).map((t) => t.status), ["done", "done"], "tasks --file");

  writeFileSync(at("docs/plan.md"), "# Plan\n\nTulips\n\n[gone](none.md)\n");
  assert.match(JSON.stringify(await run("search", "Tulips", "--project", "Site")), /plan\.md/, "search");
  writeFileSync(at("docs/plan.md"), "# Plan\n\nRoses\n\n[gone](nowhere.md)\n");
  assert.match(JSON.stringify(await run("links", "check", "Site")), /nowhere\.md/, "links check");
  writeFileSync(at("docs/plan.md"), `# Plan\n\n${T}js\nlet a\n`);
  assert.deepEqual((await run<{ problems: Row[] }>("check", "--project", "Site")).problems.map((p) => p.rule), ["code"], "check");

  writeFileSync(at("docs/new.md"), "# New\n\nLilies\n");
  assert.match(JSON.stringify(await run("files", "Site")), /new\.md/, "files");
  writeFileSync(at("docs/newer.md"), "# Newer\n\nLilies\n");
  assert.match(JSON.stringify(await run("folder", "list", "Site")), /"files":4/, "folder list");
  rmSync(at("docs/old.md"));
  assert.doesNotMatch(JSON.stringify(await run("files", "Site")), /old\.md/, "files, after a delete");

  writeFileSync(at("docs/plan.md"), "# Changed\n\nText\n");
  assert.match(JSON.stringify(await run("file", "headings", at("docs/plan.md"))), /Changed/, "headings");
  assert.match(JSON.stringify(await run("file", "text", at("docs/plan.md"))), /Text/, "text");
});

test("changes and what was not read yet are there on the first look", async () => {
  const { at, run } = await openProject();
  await run("changes", "list", "Site");
  writeFileSync(at("docs/plan.md"), "# Plan\n\n- [ ] Water, and weed\n");
  assert.match(JSON.stringify(await run("changes", "list", "Site")), /plan\.md/, "changes list");
  assert.match(JSON.stringify(await run("changes", "show", at("docs/plan.md"))), /Water, and weed/, "changes show");
});

test("a review's state is what was last answered, and it says when a file is gone", async () => {
  const { at, run } = await openProject();
  const { id } = await run<{ id: string }>("review", "request", at("docs/old.md"), "--message", "Look");
  rmSync(at("docs/old.md"));
  const now = await run<{ state: string; files: { there: boolean }[] }>("review", "status", id);
  assert.deepEqual([now.state, now.files[0]!.there], ["open", false]);
});

test("a closed project lists what its open window lists, with and without all files", async () => {
  const { at, run, close } = await openProject();
  writeFileSync(at("docs/logo.bin"), "x");
  writeFileSync(at("Makefile"), "all:\n");
  const paths = async (): Promise<string[]> => (await run<{ path: string }[]>("files", "Site")).map((f) => f.path);
  for (const all of [false, true]) {
    await run("file", "show-all", "Site", ...(all ? [] : ["--off"]));
    const open = [await paths(), await run("folder", "list", "Site")];
    const undo = close();
    const closed = [await paths(), await run("folder", "list", "Site")];
    undo();
    assert.deepEqual(closed, open);
    assert.equal((open[0] as string[]).includes(at("Makefile")), all);
  }
});

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCommandLine } from "../src/cli/parse";
import { findHandlers, searchCall } from "../src/main/commands/find";
import type { CommandContext } from "../src/main/commands/handlers";
import { fairShare, runSearch, searchFiles, type SearchFile, type SearchHit } from "../src/main/search";
import type { AppWindow } from "../src/main/windows";
import { snippet } from "../src/main/searchWorker";
import type { CliRequest, FileChange, Project } from "../src/shared/contract";
import type { SearchBatch } from "../src/shared/requests/find";
import { keeps, makeFilter, words } from "../src/shared/searchFilter";
import { compile, matchLine, PLAIN, splitLines, type MatchOptions } from "../src/shared/textMatch";

const here = process.cwd();

function count(text: string, query: string, options: Partial<MatchOptions> = {}): number {
  const compiled = compile(query, { ...PLAIN, ...options });
  assert.ok(compiled.ok, query);
  return splitLines(text).reduce((n, line) => n + matchLine(compiled.pattern, line).length, 0);
}

test("the matching rule: case, whole word, regular expressions, lines", () => {
  assert.equal(count("Plan plan PLAN planet", "plan"), 4);
  assert.equal(count("Plan plan PLAN planet", "plan", { matchCase: true }), 2);
  assert.equal(count("Plan plan PLAN planet my_plan", "plan", { wholeWord: true }), 3);
  assert.equal(count("Größe größe", "GRÖSSE"), 0, "no folding beyond capitals");
  assert.equal(count("Éclair éclair", "ÉCLAIR"), 2, "capitals of every alphabet");
  assert.equal(count("café cafés", "café", { wholeWord: true }), 1, "accented letters are letters");
  assert.equal(count("a.b axb", "a.b"), 1, "plain text is not a pattern");
  assert.equal(count("a.b axb", "a.b", { regex: true }), 2);
  assert.equal(count("v1.2 v10.20", String.raw`v\d+\.\d+`, { regex: true }), 2);
  assert.equal(count("one\ntwo\r\nthree", "o\nt"), 0, "a match never crosses a line break");
  assert.equal(count("one\r\ntwo", "one$", { regex: true }), 1, "\\r is not part of the line");
  assert.equal(count("aaa", "a*", { regex: true }), 1, "empty matches are skipped, the rest found");
  assert.equal(count("x😀y😀", "(?:)", { regex: true }), 0, "only empty matches: none, and it ends");
  assert.equal(count("a/b", "a/b"), 1);
  assert.equal(count("[x] (y) {z} ^$ |", "[x] (y) {z} ^$ |"), 1);
});

test("a wrong regular expression or empty text says why", () => {
  const bad = compile("(a", { ...PLAIN, regex: true });
  assert.ok(!bad.ok && /not valid/.test(bad.error));
  const empty = compile("", PLAIN);
  assert.ok(!empty.ok && /empty/.test(empty.error));
  assert.ok(compile("(a", PLAIN).ok, "plain text with a bracket is fine");
});

test("a line is cut around its first match", () => {
  const line = `${" ".repeat(10)}${"x".repeat(300)} needle ${"y".repeat(300)}`;
  const at = line.indexOf("needle");
  const s = snippet(line, [[at, at + 6]]);
  assert.ok(s.text.length <= 200);
  assert.equal(s.text.slice(s.spans[0]![0], s.spans[0]![1]), "needle");
  const short = snippet("   - [ ] buy milk", [[9, 13]]);
  assert.equal(short.text, "- [ ] buy milk", "leading spaces go");
  assert.deepEqual(short.spans, [[6, 10]]);
});

test("filters: endings, paths anywhere, folder name first", () => {
  const f = makeFilter(words("docs, *.md"), words("old"));
  assert.ok(keeps(f, "site", "docs/a.md"));
  assert.ok(!keeps(f, "site", "docs/a.csv"), "only .md");
  assert.ok(!keeps(f, "site", "notes/a.md"), "only docs");
  assert.ok(!keeps(f, "site", "docs/old/a.md"), "old is left out");
  assert.ok(keeps(makeFilter(["site"], []), "Site", "x/a.md"), "the folder's name counts, capitals don't");
  assert.ok(keeps(makeFilter(["notes/old"], []), "site", "a/notes/old/b.md"));
  assert.ok(!keeps(makeFilter(["notes/old"], []), "site", "notes/x/old/b.md"), "one after the other");
  assert.ok(!keeps(makeFilter([], [], ["csv"]), "site", "a.md"));
  assert.ok(keeps(makeFilter([], [], [".CSV"]), "site", "a.csv"));
  assert.deepEqual(words(" a, ,b ,"), ["a", "b"]);
});

function project(files: Record<string, string>): { root: string; list: SearchFile[] } {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-find-")));
  const list: SearchFile[] = [];
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
    list.push({ entry: { relPath: rel }, path });
  }
  return { root, list };
}

test("the project search finds lines and names, and knows when there are more", async () => {
  const { root, list } = project({ "plan.md": "# Plan\nnothing\nthe plan, the PLAN", "b.md": "no\n", "notes/plans.md": "x" });
  const all = await searchFiles(list, "plan", 50);
  assert.deepEqual(
    all.hits.map((h) => `${h.path.slice(root.length + 1)}:${h.line}:${h.column}`),
    ["plan.md:null:null", "plan.md:1:3", "plan.md:3:5", "notes/plans.md:null:null"],
  );
  assert.equal(all.truncated, false);
  const two = await searchFiles(list, "plan", 2);
  assert.equal(two.hits.length, 2);
  assert.equal(two.truncated, true);
  const exact = await searchFiles(list, "PLAN", 50, { ...PLAIN, matchCase: true, wholeWord: true });
  assert.deepEqual(exact.hits.map((h) => h.line), [3]);
});

test("the project search streams, can be stopped, and skips what it can't read", async () => {
  const many: Record<string, string> = {};
  for (let i = 0; i < 300; i++) many[`f${i}.md`] = "alpha\n".repeat(200);
  const { root, list } = project(many);
  list.push({ entry: { relPath: "gone.md" }, path: join(root, "gone.md") });
  let batches = 0;
  const run = runSearch(list, "alpha", PLAIN, { maxLines: 1e9, names: false }, () => batches++);
  const done = await run.done;
  assert.ok(batches >= 1);
  assert.equal(done.searched, 301);
  assert.deepEqual(done.skipped, [300]);
  const stopped = runSearch(list, "alpha", PLAIN, { maxLines: 1e9, names: false }, () => stopped.cancel());
  assert.equal((await stopped.done).cancelled, true);
});

test("a regular expression that never ends stops with an error", async () => {
  const { list } = project({ "a.md": "fine", "b.md": `${"a".repeat(40)}!` });
  const started = Date.now();
  await assert.rejects(searchFiles(list, "(a+)+$", 50, { ...PLAIN, regex: true }), /takes too long in b\.md/);
  assert.ok(Date.now() - started < 8000);
});

function request(...argv: string[]): CliRequest {
  const parsed = parseCommandLine(argv);
  assert.equal(parsed.kind, "request", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "request" }>).request;
}

test("search and find take the match options", () => {
  assert.deepEqual(request("search", "x", "--case", "--regex", "--type", "md", "--type", "csv", "--exclude", "old", "--show"), {
    cmd: "search",
    project: here,
    query: "x",
    limit: 50,
    options: { matchCase: true, wholeWord: false, regex: true },
    types: ["md", "csv"],
    exclude: ["old"],
    show: true,
    background: false,
  });
  assert.deepEqual(request("find", "a.md", "Plan", "--word"), {
    cmd: "find",
    path: join(here, "a.md"),
    query: "Plan",
    options: { matchCase: false, wholeWord: true, regex: false },
    show: false,
    background: false,
  });
});

test("search --all is its own option, and not with one project's options", () => {
  const all = request("search", "x", "--all", "--type", "md");
  assert.equal((all as { all?: boolean }).all, true);
  for (const extra of [["--project", "site"], ["--folder", "notes"], ["--show"]]) {
    assert.throws(() => parseCommandLine(["search", "x", "--all", ...extra]), new RegExp(`leave out ${extra[0]}`));
  }
});

/** Three projects on disk: one open, one closed, one whose folder is gone. */
function threeProjects() {
  const garden = project({ "rose.md": "the rose garden\n", "notes/plan.md": "plan the garden\n" });
  const kitchen = project({ "soup.md": "a garden soup\nno\n", "old/bread.md": "garden bread\n" });
  const gone = join(garden.root, "..", `filemark-gone-${Date.now()}`);
  const projects: Project[] = [
    { id: "p1", name: "Garden", folders: [{ id: "f1", path: garden.root, label: "garden" }], addedAt: 1, lastOpenedAt: 1 } as Project,
    { id: "p2", name: "Kitchen", folders: [{ id: "f2", path: kitchen.root, label: "kitchen" }], addedAt: 2, lastOpenedAt: null } as Project,
    { id: "p3", name: "Attic", folders: [{ id: "f3", path: gone, label: "attic" }], addedAt: 3, lastOpenedAt: null } as Project,
  ];
  const before = JSON.stringify(projects);
  const listing: Record<string, SearchFile[]> = { p1: garden.list, p2: kitchen.list, p3: [] };
  const sent: unknown[] = [];
  const c = {
    state: { projects, shelf: () => ({ value: {} }) },
    // A search only reads: any other use of the windows is a mistake.
    windows: new Proxy({ fileListeners: new Set() }, { get: (t, key) => (key === "fileListeners" ? t.fileListeners : assert.fail("a search used the windows")) }),
    find: (name: string) => projects.find((p) => p.name === name)!,
    files: async (p: Project) => listing[p.id]!.map((f) => ({ entry: { folderId: p.folders[0]!.id, relPath: f.entry.relPath }, path: f.path })),
  } as unknown as CommandContext;
  const win = { send: (e: unknown) => sent.push(e) } as unknown as AppWindow;
  return { c, win, sent, projects, before, gone };
}

test("search every project: each hit names its project, a missing folder is named and skipped", async () => {
  const { c, projects, before, gone } = threeProjects();
  const r = (await findHandlers.search({ cmd: "search", project: "", query: "garden", limit: 50, all: true, exclude: ["old"] }, c)) as {
    hits: SearchHit[];
    projects: number;
    missing: { project: string; path: string }[];
  };
  assert.deepEqual(
    r.hits.filter((h) => h.line !== null).map((h) => `${h.project}:${h.path.split("/").pop()}:${h.line}`),
    ["Garden:rose.md:1", "Garden:plan.md:1", "Kitchen:soup.md:1"],
    "old/ is left out in every project",
  );
  assert.ok(r.hits.every((h) => h.projectId?.startsWith("p")));
  assert.equal(r.projects, 3);
  assert.deepEqual(r.missing, [{ project: "Attic", path: gone }]);
  assert.equal(JSON.stringify(projects), before, "no project changed");
  const two = (await findHandlers.search({ cmd: "search", project: "", query: "garden", limit: 2, all: true }, c)) as {
    hits: SearchHit[];
    truncated: boolean;
    total: number;
    byProject: { project: string; hits: number; shown: number; files: number }[];
    more: string | null;
  };
  assert.deepEqual(two.hits.map((h) => h.project), ["Garden", "Kitchen"], "one limit, shared: no project with hits looks empty");
  assert.equal(two.truncated, true);
  assert.equal(two.total, 4);
  assert.deepEqual(two.byProject.map((p) => `${p.project} ${p.shown}/${p.hits} in ${p.files}`), ["Garden 1/2 in 2", "Kitchen 1/2 in 2"]);
  assert.equal(two.more, "--limit 4");
  const all = (await findHandlers.search({ cmd: "search", project: "", query: "garden", limit: 50, all: true }, c)) as { truncated: boolean; more: string | null };
  assert.equal(all.truncated, false);
  assert.equal(all.more, null);
  await assert.rejects(Promise.resolve(findHandlers.search({ cmd: "search", project: "", query: "x", limit: 5, all: true, folder: "a" }, c)), /--folder is for one project/);
  // One project says its total the same way.
  const one = (await findHandlers.search({ cmd: "search", project: "Garden", query: "garden", limit: 1 }, c)) as { hits: SearchHit[]; truncated: boolean; total: number; totalExact: boolean; more: string | null };
  assert.deepEqual([one.hits.length, one.truncated, one.total, one.totalExact, one.more], [1, true, 2, true, "--limit 2"]);
  const whole = (await findHandlers.search({ cmd: "search", project: "Garden", query: "garden", limit: 50 }, c)) as { truncated: boolean; total: number; more: string | null };
  assert.deepEqual([whole.truncated, whole.total, whole.more], [false, 2, null]);
});

test("the search panel's All projects: this project first, results tagged, then done with the missing folder", async () => {
  const { c, win, sent, projects } = threeProjects();
  await searchCall(c, win, projects[1]!, { cmd: "start", id: 7, search: { query: "garden", options: PLAIN, include: "", exclude: "", scope: "all" } });
  const batches = sent.map((e) => (e as { batch: SearchBatch }).batch);
  const files = batches.flatMap((b) => b.files);
  assert.deepEqual(
    files.map((f) => `${f.project!.name}${f.project!.here ? "*" : ""}:${f.path}`),
    ["Kitchen*:soup.md", "Kitchen*:old/bread.md", "Garden:rose.md", "Garden:notes/plan.md"],
  );
  const last = batches.at(-1)!;
  assert.equal(last.done, true);
  assert.deepEqual(last.missing?.map((m) => m.project), ["Attic"]);
  sent.length = 0;
  await searchCall(c, win, projects[1]!, { cmd: "start", id: 8, search: { query: "garden", options: PLAIN, include: "", exclude: "" } });
  const own = sent.flatMap((e) => (e as { batch: SearchBatch }).batch.files);
  assert.equal(own.length, 2, "this project only");
  assert.ok(own.every((f) => f.project === undefined), "no project tag for one project");
});

test("All projects follows changes on disk in another open project", async () => {
  const { c, sent, projects } = threeProjects();
  const listeners = new Set<(projectId: string, changes: FileChange[]) => void>();
  const live = c as unknown as { windows: unknown; pathOf: (p: Project, f: { relPath: string }) => string };
  live.windows = { fileListeners: listeners };
  live.pathOf = (p, f) => join(p.folders[0]!.path, f.relPath);
  const win = { send: (e: unknown) => sent.push(e), browser: { isDestroyed: () => false } } as unknown as AppWindow;
  await searchCall(c, win, projects[1]!, { cmd: "start", id: 9, search: { query: "garden", options: PLAIN, include: "", exclude: "", scope: "all" } });
  assert.equal(listeners.size, 1);
  const garden = projects[0]!.folders[0]!.path;
  writeFileSync(join(garden, "rose.md"), "no roses now\n");
  writeFileSync(join(garden, "new.md"), "a new garden\n");
  sent.length = 0;
  for (const listen of listeners)
    listen("p1", [
      { folderId: "f1", relPath: "rose.md", type: "changed" },
      { folderId: "f1", relPath: "new.md", type: "added" },
      { folderId: "f1", relPath: "notes/plan.md", type: "removed" },
    ]);
  for (let i = 0; i < 100 && !sent.length; i++) await new Promise((r) => setTimeout(r, 20));
  const batch = (sent[0] as { batch: SearchBatch }).batch;
  assert.equal(batch.id, 9);
  assert.deepEqual(batch.live?.dropped.map((f) => f.relPath), ["rose.md", "new.md", "notes/plan.md"]);
  assert.deepEqual(batch.files.map((f) => `${f.project?.name}:${f.path}`), ["Garden:new.md"]);
  sent.length = 0;
  for (const listen of listeners) listen("p2", [{ folderId: "f2", relPath: "soup.md", type: "changed" }]);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(sent.length, 0, "the window's own project goes through its own changes");
});

test("a limit is shared fairly: equal parts, and what one does not use goes to the others", () => {
  assert.deepEqual(fairShare([200, 5, 0, 40], 50), [23, 5, 0, 22]);
  assert.deepEqual(fairShare([3, 3], 50), [3, 3]);
  assert.deepEqual(fairShare([10, 10, 10], 2), [1, 1, 0], "fewer places than groups: one each while they last");
  assert.deepEqual(fairShare([], 5), []);
  const big = fairShare([1000, 1000, 1], 101);
  assert.equal(big.reduce((a, b) => a + b, 0), 101);
  assert.equal(big[2], 1);
});

test("each group of files has its own limit, so later groups still get results", async () => {
  const many: Record<string, string> = {};
  for (let i = 0; i < 20; i++) many[`a${i}.md`] = "word\n".repeat(50);
  many["z.md"] = "word\n";
  const { list } = project(many);
  const of = list.map((f) => (f.entry.relPath === "z.md" ? 1 : 0));
  const lines: number[] = [0, 0];
  const run = runSearch(list, "word", PLAIN, { maxLines: 200, names: false, groups: { of, max: 100 } }, (results) => {
    for (const r of results) lines[of[r.index]!]! += r.lines.length;
  });
  const done = await run.done;
  assert.deepEqual(lines, [100, 1]);
  assert.deepEqual(done.full, [0]);
  assert.equal(done.truncated, true);
});

/** One project with two folders that both hold a "plans" directory. */
function twoFolders() {
  const docs = project({ "plans/a.md": "draft one\n", "plans/2026/b.md": "draft two\n", "other.md": "draft\n" });
  const notes = project({ "plans/c.md": "draft three\n" });
  const desk = { id: "p1", name: "Desk", folders: [{ id: "f1", path: docs.root, label: "docs" }, { id: "f2", path: notes.root, label: "notes" }], addedAt: 1, lastOpenedAt: 1 } as Project;
  const asked: unknown[] = [];
  const opened: string[] = [];
  const c = {
    state: { projects: [desk], shelf: () => ({ value: {} }) },
    windows: { fileListeners: new Set(), openProject: (p: Project) => opened.push(p.name) },
    find: () => desk,
    files: async () => [
      ...docs.list.map((f) => ({ entry: { folderId: "f1", relPath: f.entry.relPath }, path: f.path })),
      ...notes.list.map((f) => ({ entry: { folderId: "f2", relPath: f.entry.relPath }, path: f.path })),
    ],
    ask: async (_p: Project, request: unknown) => asked.push(request),
  } as unknown as CommandContext;
  const sent: unknown[] = [];
  const win = { send: (e: unknown) => sent.push(e) } as unknown as AppWindow;
  const panel = async (folder: { folderId: string; dir: string }, exclude = "") => {
    sent.length = 0;
    await searchCall(c, win, desk, { cmd: "start", id: 1, search: { query: "draft", options: PLAIN, include: "", exclude, scope: "folder", folder: { ...folder, name: "x" } } });
    const batches = sent.map((e) => (e as { batch: SearchBatch }).batch);
    return { paths: batches.flatMap((b) => b.files.map((f) => f.path)).sort(), last: batches.at(-1)! };
  };
  return { c, desk, docs, asked, opened, panel };
}

test("the search panel's folder: exactly that folder by id, at any depth, with include and leave-out on top", async () => {
  const { panel } = twoFolders();
  assert.deepEqual((await panel({ folderId: "f1", dir: "plans" })).paths, ["docs/plans/2026/b.md", "docs/plans/a.md"], "not notes/plans, which has the same name");
  assert.deepEqual((await panel({ folderId: "f2", dir: "plans" })).paths, ["notes/plans/c.md"]);
  assert.deepEqual((await panel({ folderId: "f1", dir: "plans/2026" })).paths, ["docs/plans/2026/b.md"]);
  assert.deepEqual((await panel({ folderId: "f1", dir: "" })).paths, ["docs/other.md", "docs/plans/2026/b.md", "docs/plans/a.md"]);
  assert.deepEqual((await panel({ folderId: "f1", dir: "plans" }, "2026")).paths, ["docs/plans/a.md"], "leave-out still works inside it");
  assert.deepEqual((await panel({ folderId: "f1", dir: "plan" })).last.folderGone, true, "a name that only starts the same is not the folder");
  const gone = await panel({ folderId: "f9", dir: "" });
  assert.deepEqual([gone.paths, gone.last.done, gone.last.folderGone], [[], true, true], "a removed folder says so");
});

test("search --folder takes a folder at any depth, and --show opens the panel on exactly that folder", async () => {
  const { c, docs, asked, opened } = twoFolders();
  const hits = async (folder: string) =>
    ((await findHandlers.search({ cmd: "search", project: "Desk", query: "draft", limit: 50, folder }, c)) as { hits: SearchHit[] }).hits.filter((h) => h.line !== null).map((h) => h.path.slice(docs.root.length + 1));
  assert.deepEqual(await hits(join(docs.root, "plans", "2026")), ["plans/2026/b.md"]);
  assert.deepEqual((await hits(join(docs.root, "plans"))).sort(), ["plans/2026/b.md", "plans/a.md"]);
  assert.equal((await hits("docs")).length, 3);
  await assert.rejects(Promise.resolve(hits(join(docs.root, "nothere"))), /Folder not found/);
  await findHandlers.search({ cmd: "search", project: "Desk", query: "draft", limit: 50, folder: join(docs.root, "plans", "2026"), types: ["md"], show: true }, c);
  assert.deepEqual(opened, ["Desk"]);
  assert.deepEqual(asked, [
    { ask: "search.show", search: { query: "draft", options: PLAIN, include: "*.md", exclude: "", scope: "folder", folder: { folderId: "f1", dir: "plans/2026", name: "docs/plans/2026" } } },
  ]);
});

test("search --folder with a name that only folders inside have: their paths to choose from", async () => {
  const { c, docs } = twoFolders();
  const notes = (c as unknown as { state: { projects: Project[] } }).state.projects[0]!.folders[1]!.path;
  const search = (folder: string) => findHandlers.search({ cmd: "search", project: "Desk", query: "draft", limit: 50, folder }, c);
  await assert.rejects(Promise.resolve(search("plans")), (err: Error) => {
    assert.match(err.message, /"plans" matches 2 folders in project "Desk"/);
    assert.ok(err.message.includes(join(docs.root, "plans")) && err.message.includes(join(notes, "plans")));
    return true;
  });
  await assert.rejects(Promise.resolve(search("2026")), (err: Error) => {
    assert.match(err.message, /has no folder "2026"/);
    assert.ok(err.message.includes(`--folder ${join(docs.root, "plans", "2026")}`));
    return true;
  });
  await assert.rejects(Promise.resolve(search("nowhere")), /has no folder "nowhere"/);
});

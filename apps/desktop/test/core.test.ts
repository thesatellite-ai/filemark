import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isNoiseDir, isRenderable } from "../src/main/fileRules";
import { resolveInFolder, walkFolder } from "../src/main/files";
import { findHeadings, matchHeading } from "../src/main/headings";
import { foldersContaining, matchProject } from "../src/main/match";
import { StateFile, stateNotes } from "../src/main/stateFile";
import { AppState } from "../src/main/state";
import { guardTestBuild, TEST_BUILD_FILE, TEST_REAL_HOME_ENV } from "../src/shared/testBuild";
import type { Project, ProjectFolder } from "../src/shared/contract";

const scratch = (): string => realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));
const folder = (path: string, id = path): ProjectFolder => ({ id, path, label: "x", source: { kind: "local" } });
const project = (id: string, name: string, ...paths: string[]): Project => ({
  id, name, folders: paths.map((p) => folder(p)), addedAt: 0, lastOpenedAt: null,
});

test("file rules come from the extension", () => {
  assert.ok(isRenderable("A.MD") && isRenderable("x.csv") && !isRenderable("x.sh"));
  assert.ok(isNoiseDir("node_modules") && !isNoiseDir("docs"));
});

test("a relative path can't leave its folder", () => {
  const f = folder("/work/docs");
  for (const bad of ["", "..", "../x.md", "a/../../x.md", "/etc/passwd", "a//b.md", "./a.md", "a\0.md"]) {
    assert.equal(resolveInFolder(f, bad), null, bad);
  }
  assert.equal(resolveInFolder(f, "a/b..c.md"), "/work/docs/a/b..c.md");
});

test("the walk follows links, skips noise and survives loops", async () => {
  const root = scratch();
  const outside = scratch();
  mkdirSync(join(root, "a/node_modules"), { recursive: true });
  for (const p of ["top.md", "a/in.md", "a/no.sh", "a/node_modules/skip.md"]) writeFileSync(join(root, p), "x");
  writeFileSync(join(outside, "far.md"), "x");
  symlinkSync(outside, join(root, "linked"));
  symlinkSync(root, join(root, "a/loop"));
  symlinkSync(root, join(outside, "back"));
  symlinkSync(join(root, "gone.md"), join(root, "broken.md"));
  const { files } = await walkFolder(folder(root));
  assert.deepEqual([...files.keys()].sort(), ["a/in.md", "linked/far.md", "top.md"]);
});

test("projects match by id, name and deepest path", () => {
  const root = scratch();
  mkdirSync(join(root, "repo/docs"), { recursive: true });
  mkdirSync(join(root, "repo2"));
  writeFileSync(join(root, "repo/docs/a.md"), "x");
  symlinkSync(join(root, "repo/docs"), join(root, "link"));
  const all = [project("1", "Repo", join(root, "repo")), project("2", "Docs", join(root, "link")), project("3", "repo", "/nowhere")];
  assert.equal(foldersContaining(all, join(root, "repo/docs/a.md"))[0]?.project.id, "2");
  assert.equal(foldersContaining(all, join(root, "repo/docs/a.md"))[0]?.relPath, "a.md");
  assert.equal(foldersContaining(all, join(root, "repo2/a.md")).length, 0);
  assert.deepEqual(matchProject(all, "Repo"), { kind: "one", project: all[0] });
  assert.equal(matchProject(all, "REPO").kind, "many");
  assert.equal(matchProject(all, "docs").kind, "one");
  assert.equal(matchProject(all, join(root, "repo")).kind, "one");
  assert.equal(matchProject(all, "nope").kind, "none");
});

test("state survives a restart; a broken file is kept aside", () => {
  const home = join(scratch(), "state");
  const first = new AppState(home);
  const added = first.addProject(["/work/a"], "A");
  first.shelf(added.id).value["__proto__x"] = 1;
  first.shelf(added.id).save();
  first.flush();
  const bare = first.addProject([], "No folders");
  const emptied = first.addProject(["/work/b"], "Emptied");
  first.removeFolder(emptied, emptied.folders[0]!.id);
  const second = new AppState(home);
  assert.ok(first.isNew && !second.isNew, "only a home never used is new");
  assert.deepEqual(second.projects, [added, bare, emptied]);
  assert.deepEqual(second.projects.map((p) => p.folders.length), [1, 0, 0]);
  assert.equal(second.shelf(added.id).value["__proto__x"], 1);

  writeFileSync(join(home, "projects.json"), '{"projects": [');
  assert.deepEqual(new AppState(home).projects, []);
  const aside = readdirSync(home).find((f) => f.startsWith("projects.json.corrupt-"));
  assert.equal(readFileSync(join(home, aside!), "utf8"), '{"projects": [');
});

test("a project without folders can be found by name, and gets them later", () => {
  const root = scratch();
  const state = new AppState(join(root, "state"));
  const bare = state.addProject([], "Client work");
  assert.deepEqual(matchProject(state.projects, "client WORK"), { kind: "one", project: bare });
  assert.deepEqual(foldersContaining(state.projects, join(root, "a.md")), []);
  assert.equal(matchProject(state.projects, root).kind, "none");
  mkdirSync(join(root, "docs"));
  symlinkSync(join(root, "docs"), join(root, "link"));
  const added = state.addFolder(bare, join(root, "docs"));
  assert.equal(state.addFolder(bare, join(root, "link")), added, "the same folder through a link is not added twice");
  assert.deepEqual(matchProject(state.projects, join(root, "docs")), { kind: "one", project: bare });
});

test("two projects with one folder are both named, not guessed", () => {
  const all = [project("1", "A", "/work/docs"), project("2", "B", "/work/docs"), project("3", "C", "/work")];
  assert.deepEqual(matchProject(all, "/work/docs/x.md"), { kind: "many", projects: [all[0], all[1]] });
});

test("taking out a folder takes its tabs along; the rest stays", () => {
  const home = join(scratch(), "state");
  const state = new AppState(home);
  const p = state.addProject(["/work/a", "/work/b"], "P");
  const [a, b] = p.folders.map((f) => f.id) as [string, string];
  const session = state.session(p.id).value;
  session.tabs = [{ folderId: a, relPath: "1.md" }, { folderId: b, relPath: "2.md" }];
  session.active = session.tabs[0]!;
  session.scroll = { [`${a}:1.md`]: 10, [`${b}:2.md`]: 20 };
  state.removeFolder(p, a);
  state.flush();
  const after = new AppState(home).session(p.id).value;
  assert.deepEqual(after.tabs, [{ folderId: b, relPath: "2.md" }]);
  assert.deepEqual(after.active, after.tabs[0]);
  assert.deepEqual(after.scroll, { [`${b}:2.md`]: 20 });
});

test("a removed project leaves nothing behind", () => {
  const home = join(scratch(), "state");
  const state = new AppState(home);
  const [gone, kept] = [state.addProject([], "Gone"), state.addProject([], "Kept")];
  for (const { id } of [gone, kept]) {
    state.session(id).saveNow();
    state.shelf(id).saveNow();
  }
  state.setOpenIds([gone.id, kept.id]);
  state.removeProject(gone.id);
  assert.deepEqual(new AppState(home).openIds, [kept.id]);
  for (const dir of ["sessions", "storage"]) {
    assert.ok(!existsSync(join(home, dir, `${gone.id}.json`)));
    assert.ok(existsSync(join(home, dir, `${kept.id}.json`)));
  }
});

test("a state file of the wrong shape is kept aside; unknown fields are fine", () => {
  const load = (content: object): { names: string[]; aside: boolean } => {
    const home = scratch();
    writeFileSync(join(home, "projects.json"), JSON.stringify(content));
    const names = new AppState(home).projects.map((p) => p.name);
    return { names, aside: readdirSync(home).some((f) => f.includes(".corrupt-")) };
  };
  const p = { id: "1", name: "P", folders: [{ id: "f", path: "/work", label: "work", later: true }] };
  assert.deepEqual(load({ projects: [p], open: [], later: 1 }), { names: ["P"], aside: false });
  for (const bad of [{ projects: [p] }, { projects: {}, open: [] }, [p]]) {
    assert.deepEqual(load(bad), { names: [], aside: true });
  }
});

test("one project this version can't read is left out, kept in the file and named once", () => {
  const home = scratch();
  const path = join(home, "projects.json");
  const good = (id: string, name: string) => ({ id, name, folders: [{ id: `f${id}`, path: `/work/${id}`, label: id, color: "red" }], later: { x: 1 } });
  const newer = { id: "2", name: "Remote one", folders: [{ id: "f2", remote: "host:/x", label: "x" }] };
  const original = JSON.stringify({ version: 2, projects: [good("1", "A"), newer, good("3", "C")], open: ["1", "2"], later: "kept" });
  writeFileSync(path, original);
  const notesBefore = stateNotes.length;

  const state = new AppState(home);
  assert.deepEqual(state.projects.map((p) => p.name), ["A", "C"]);
  assert.deepEqual(state.openIds, ["1"]);
  const copies = readdirSync(home).filter((f) => f.startsWith("projects.json.skipped-"));
  assert.equal(copies.length, 1);
  assert.equal(readFileSync(join(home, copies[0]!), "utf8"), original, "the copy is the file as it was");
  assert.ok(!readdirSync(home).some((f) => f.includes(".corrupt-")));
  assert.equal(stateNotes.length, notesBefore + 1);
  assert.match(stateNotes.at(-1)!, /the project "Remote one"/);

  // A save writes the skipped entry and every unknown field back.
  state.addProject([], "D");
  const written = JSON.parse(readFileSync(path, "utf8")) as { version: number; later: string; projects: Record<string, unknown>[] };
  assert.equal(written.version, 2);
  assert.equal(written.later, "kept");
  assert.deepEqual(written.projects.map((p) => p.name), ["A", "C", "D", "Remote one"]);
  assert.deepEqual(written.projects[3], newer);
  assert.deepEqual(written.projects[0]!.later, { x: 1 });
  assert.equal((written.projects[0]!.folders as Record<string, unknown>[])[0]!.color, "red");

  // The next start leaves it out again without a new copy or note.
  assert.deepEqual(new AppState(home).projects.map((p) => p.name), ["A", "C", "D"]);
  assert.equal(readdirSync(home).filter((f) => f.startsWith("projects.json.skipped-")).length, 1);
  assert.equal(stateNotes.length, notesBefore + 1);
});

test("a half-written or empty state file is kept aside and named", () => {
  for (const text of ['{"version": 1, "projects": [{"id": "1", "na', ""]) {
    const home = scratch();
    writeFileSync(join(home, "projects.json"), text);
    const notesBefore = stateNotes.length;
    assert.deepEqual(new AppState(home).projects, []);
    const aside = readdirSync(home).find((f) => f.startsWith("projects.json.corrupt-"));
    assert.equal(readFileSync(join(home, aside!), "utf8"), text);
    assert.equal(stateNotes.length, notesBefore + 1);
    assert.match(stateNotes.at(-1)!, new RegExp(`kept as .*${aside}`));
  }
});

test("an unreadable state file is an error, not a fresh start", () => {
  assert.throws(() => new StateFile(scratch(), {}, () => ({})));
});

test("headings match by text and link name, not in code", () => {
  const h = findHeadings("---\ntitle: x\n---\n# One\n```sh\n# not\n```\nTwo *b*\n---\n## Build order ##\n");
  assert.deepEqual(h, [{ line: 4, level: 1, text: "One" }, { line: 8, level: 2, text: "Two b" }, { line: 10, level: 2, text: "Build order" }]);
  assert.equal(matchHeading(h, "build-order")?.line, 10);
  assert.equal(matchHeading(h, "not"), undefined);
});

// The guard of a test build, with a made-up "real" folder: never the real one.
test("a test build runs only with a test home, and always headless", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "fm-guard-")));
  const realHome = join(root, "real");
  mkdirSync(join(realHome, "sub"), { recursive: true });
  symlinkSync(realHome, join(root, "link"));
  const testCode = join(root, "test-code");
  mkdirSync(testCode);
  writeFileSync(join(testCode, TEST_BUILD_FILE), "");
  const normalCode = join(root, "normal-code");
  mkdirSync(normalCode);

  // What the guard did: the stop message, or null when it let the start go on.
  const run = (codeDir: string, env: NodeJS.ProcessEnv): string | null => {
    try {
      guardTestBuild(codeDir, env, realHome, (message) => { throw new Error(message); });
      return null;
    } catch (error) {
      return (error as Error).message;
    }
  };

  // Refused: no home (a bare start, any argument), the real folder, inside it, through a link.
  assert.match(run(testCode, {}) ?? "", /test build.*FILEMARK_HOME/);
  for (const home of [realHome, join(realHome, "sub"), join(realHome, "not-made-yet"), join(root, "link"), join(root, "link", "sub")]) {
    assert.match(run(testCode, { FILEMARK_HOME: home }) ?? "", /real Filemark folder/, home);
  }
  // The stand-in folder adds a refusal, it never lifts the real one.
  const other = join(root, "other");
  assert.match(run(testCode, { FILEMARK_HOME: join(other, "x"), [TEST_REAL_HOME_ENV]: other }) ?? "", /real Filemark folder/);
  assert.match(run(testCode, { FILEMARK_HOME: realHome, [TEST_REAL_HOME_ENV]: other }) ?? "", /real Filemark folder/);

  // Allowed: a test home, and headless is turned on by itself.
  const env: NodeJS.ProcessEnv = { FILEMARK_HOME: join(root, "test-home") };
  assert.equal(run(testCode, env), null);
  assert.equal(env.FILEMARK_HEADLESS, "1");
  // A folder next to the real one whose name starts the same is not inside it.
  assert.equal(run(testCode, { FILEMARK_HOME: `${realHome}-test` }), null);

  // The normal build is not changed at all: no home, the real home, nothing set.
  for (const start of [{}, { FILEMARK_HOME: realHome }]) {
    const normal: NodeJS.ProcessEnv = { ...start };
    assert.equal(run(normalCode, normal), null);
    assert.deepEqual(normal, start);
  }
});

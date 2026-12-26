import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isNoiseDir, isRenderable } from "../src/main/fileRules";
import { resolveInFolder, walkFolder } from "../src/main/files";
import { findHeadings, matchHeading } from "../src/main/headings";
import { foldersContaining, matchProject } from "../src/main/match";
import { StateFile } from "../src/main/stateFile";
import { AppState } from "../src/main/state";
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
  assert.deepEqual(second.projects, [added, bare, emptied]);
  assert.deepEqual(second.projects.map((p) => p.folders.length), [1, 0, 0]);
  assert.equal(second.shelf(added.id).value["__proto__x"], 1);

  writeFileSync(join(home, "projects.json"), '{"projects": [');
  assert.deepEqual(new AppState(home).projects, []);
  const aside = readdirSync(home).find((f) => f.startsWith("projects.json.corrupt-"));
  assert.equal(readFileSync(join(home, aside!), "utf8"), '{"projects": [');
});

test("an unreadable state file is an error, not a fresh start", () => {
  assert.throws(() => new StateFile(scratch(), {}, () => ({})));
});

test("headings match by text and link name, not in code", () => {
  const h = findHeadings("---\ntitle: x\n---\n# One\n```sh\n# not\n```\nTwo *b*\n---\n## Build order ##\n");
  assert.deepEqual(h, [{ line: 4, text: "One" }, { line: 8, text: "Two b" }, { line: 10, text: "Build order" }]);
  assert.equal(matchHeading(h, "build-order")?.line, 10);
  assert.equal(matchHeading(h, "not"), undefined);
});

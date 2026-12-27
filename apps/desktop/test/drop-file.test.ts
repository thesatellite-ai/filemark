import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { parseCommandLine } from "../src/cli/parse";
import { Commands, dropOn } from "../src/main/commands";
import { editCall } from "../src/main/edit/calls";
import { placeOfPath } from "../src/main/edit/places";
import { UserError } from "../src/main/errors";
import { walkFolder } from "../src/main/files";
import { FolderWatcher } from "../src/main/folderWatcher";
import { foldersContaining, matchProject } from "../src/main/match";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import type { CliRequest, FileAddress, Project, WindowEvent } from "../src/shared/contract";
import { addressIn, pictureIn, ProjectLinks } from "../src/shared/linkRules";
import type { LinksUpdate } from "../src/shared/requests/links";

/**
 * A file from outside, dropped on a project's window: it joins that project by
 * itself. "far" stands for a folder full of other things, such as Downloads.
 */
function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-drop-")));
  const at = (rel: string): string => join(root, rel);
  const files = { "site/a.md": "# A\n", "far/report.md": "# Report\n", "far/second.md": "# Second\n", "far/neighbour.md": "# Neighbour\n", "far/deep/x.md": "# X\n", "far/photo.heic": "x" };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(at(rel)), { recursive: true });
    writeFileSync(at(rel), text);
  }
  const state = new AppState(at("state"));
  const site = state.addProject([at("site")], "Site");
  const other = state.addProject([], "Other");
  const opened: { project: string; file: FileAddress }[] = [];
  const windows = {
    isOpen: () => true,
    focused: () => undefined,
    // As a window does: the file it is told to open becomes the active tab.
    openProject: (project: Project) => ({
      send(event: WindowEvent) {
        if (event.type !== "open-file") return;
        opened.push({ project: project.name, file: event.file });
        const s = state.session(project.id).value;
        if (!s.tabs.some((t) => t.folderId === event.file.folderId && t.relPath === event.file.relPath)) s.tabs = [...s.tabs, event.file];
        s.active = event.file;
      },
    }),
    forProject: () => undefined,
    updateTitle() {},
    projectChanged: async () => {},
  } as unknown as WindowManager;
  const commands = new Commands(state, windows);
  const listed = async (p: Project): Promise<string[]> => (await commands.files(p)).map((f) => f.path.slice(root.length + 1)).sort();
  const cli = <T>(...argv: string[]): Promise<T> => {
    const parsed = parseCommandLine(argv) as { kind: string; request: CliRequest };
    assert.equal(parsed.kind, "request", argv.join(" "));
    return commands.run(parsed.request) as Promise<T>;
  };
  return { at, state, site, other, commands, opened, listed, cli };
}

const failsWith = (pattern: RegExp, code?: string) => (err: unknown) => err instanceof UserError && pattern.test(err.message) && (code === undefined || err.code === code);

test("a file from outside joins the project it is dropped on, alone, and opens there", async () => {
  const { at, state, site, commands, opened, listed } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  assert.deepEqual(await listed(site), ["far/report.md", "site/a.md"]);
  assert.deepEqual(opened.map((o) => [o.project, o.file.relPath]), [["Site", "report.md"]]);
  assert.equal(site.folders[1]!.label, "far");
  // The same after a restart, tab included.
  state.flush();
  const again = new AppState(state.home).project(site.id)!;
  assert.deepEqual(again.folders[1]!.only, ["report.md"]);
  assert.equal(state.session(site.id).value.tabs.length, 1);
});

test("several files at once each open; one more of that folder joins the same entry", async () => {
  const { at, site, commands, opened, listed } = setUp();
  await dropOn(commands, site, [at("far/report.md"), at("far/second.md")]);
  assert.deepEqual(opened.map((o) => o.file.relPath), ["report.md", "second.md"]);
  await dropOn(commands, site, [at("far/deep/x.md")]);
  await dropOn(commands, site, [at("far/neighbour.md")]);
  await dropOn(commands, site, [at("far/neighbour.md")]);
  assert.equal(site.folders.length, 3);
  assert.deepEqual(site.folders[1]!.only, ["report.md", "second.md", "neighbour.md"]);
  assert.deepEqual(await listed(site), ["far/deep/x.md", "far/neighbour.md", "far/report.md", "far/second.md", "site/a.md"]);
});

test("a file this project has opens here, also when another project has it more deeply", async () => {
  const { at, state, site, other, commands, opened } = setUp();
  mkdirSync(at("site/docs"));
  writeFileSync(at("site/docs/b.md"), "# B\n");
  state.addFolder(other, at("site/docs"));
  await dropOn(commands, site, [at("site/docs/b.md")]);
  assert.deepEqual(opened.map((o) => [o.project, o.file.relPath]), [["Site", "docs/b.md"]]);
  assert.equal(site.folders.length, 1);
  // Not in this one, but in another: it joins this one all the same.
  await dropOn(commands, other, [at("site/a.md")]);
  assert.equal(opened[1]!.project, "Other");
  assert.deepEqual(other.folders[1]!.only, ["a.md"]);
});

test("adding the whole folder later lifts the limit and keeps the entry", async () => {
  const { at, site, commands, listed } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const { id } = site.folders[1]!;
  await dropOn(commands, site, [at("far")]);
  assert.equal(site.folders.length, 2);
  assert.equal(site.folders[1]!.id, id);
  assert.equal(site.folders[1]!.only, undefined);
  assert.ok((await listed(site)).includes("far/deep/x.md"));
});

test("folders and files in one drop; a file of a dropped folder needs no entry of its own", async () => {
  const { at, site, commands, opened } = setUp();
  await dropOn(commands, site, [at("far/deep/x.md"), at("far/deep"), at("far/report.md")]);
  assert.deepEqual(site.folders.map((f) => [f.label, f.only]), [["site", undefined], ["deep", undefined], ["far", ["report.md"]]]);
  assert.deepEqual(opened.map((o) => o.file.relPath), ["x.md", "report.md"]);
});

test("a kind Filemark can't show is named, and the others still open", async () => {
  const { at, site, commands, opened, listed } = setUp();
  await assert.rejects(dropOn(commands, site, [at("far/photo.heic"), at("far/report.md")]), failsWith(/photo\.heic/, "not_supported"));
  assert.deepEqual(opened.map((o) => o.file.relPath), ["report.md"]);
  assert.deepEqual(site.folders[1]!.only, ["report.md"]);
  await assert.rejects(dropOn(commands, site, [at("far/photo.heic"), at("far/gone.md")]), failsWith(/photo\.heic[^]*gone\.md/));
  assert.deepEqual(await listed(site), ["far/report.md", "site/a.md"]);
});

test("a dropped link to a file is that file, under its own name", async () => {
  const { at, site, commands, listed } = setUp();
  symlinkSync(at("far/second.md"), at("alias.md"));
  await dropOn(commands, site, [at("alias.md")]);
  assert.deepEqual(site.folders[1]!.only, ["alias.md"]);
  assert.deepEqual(await listed(site), ["alias.md", "site/a.md"]);
});

test("the folder is never listed: only the named files are looked at", async () => {
  const { at, site, commands } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const walk = await walkFolder(site.folders[1]!, true);
  assert.deepEqual([...walk.files.keys()], ["report.md"]);
  assert.deepEqual([...walk.dirs], []);
  // Gone is an empty entry, not a missing folder.
  rmSync(at("far/report.md"));
  assert.equal((await walkFolder(site.folders[1]!)).files.size, 0);
});

test("matching, links and edits know only those files", async () => {
  const { at, site, other, commands } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const projects = [site, other];
  assert.equal(foldersContaining(projects, at("far/report.md")).length, 1);
  assert.equal(foldersContaining(projects, at("far/neighbour.md")).length, 0);
  assert.equal(matchProject(projects, at("far")).kind, "none");
  assert.throws(() => commands.locate(at("far/neighbour.md")), failsWith(/No project contains[^]*project add/, "not_found"));
  assert.equal(addressIn(site.folders, at("far/neighbour.md")), null);
  assert.equal(addressIn(site.folders, at("far/report.md"))?.relPath, "report.md");
  // A file of the project's own folder wins over a deeper entry that hasn't got it.
  const nested = [{ id: "all", path: at("far") }, { id: "one", path: at("far/deep"), only: ["y.md"] }];
  assert.equal(addressIn(nested, at("far/deep/x.md"))?.folderId, "all");
  const links = new ProjectLinks(site.folders, (await commands.files(site)).map((f) => f.entry), null);
  assert.equal(links.resolve("./neighbour.md", { folderId: site.folders[1]!.id, relPath: "report.md" }).kind, "ask");
  assert.throws(() => placeOfPath(commands, at("far/neighbour.md"), null), failsWith(/in no project/));
  await assert.rejects(editCall(commands, site, { cmd: "trash", entries: [{ folderId: site.folders[1]!.id, relPath: "neighbour.md" }], recursive: false }), failsWith(/not in this project/));
  // The whole folder can still become a project of its own.
  const made = (await commands.run({ cmd: "project.add", paths: [at("far")], open: false, background: true })) as { created: boolean };
  assert.equal(made.created, true);
});

test("a renamed file stays in the project with its tab, and undo brings the old name back", async () => {
  const { at, state, site, commands, listed } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const far = site.folders[1]!;
  const tabs = () => state.session(site.id).value.tabs.map((t) => t.relPath);
  await editCall(commands, site, { cmd: "rename", entry: { folderId: far.id, relPath: "report.md" }, name: "final.md" });
  assert.deepEqual(far.only, ["final.md"]);
  assert.deepEqual(tabs(), ["final.md"]);
  assert.deepEqual(new AppState(state.home).project(site.id)!.folders[1]!.only, ["final.md"]);
  await editCall(commands, site, { cmd: "undo" });
  assert.deepEqual(far.only, ["report.md"]);
  assert.deepEqual(tabs(), ["report.md"]);
  assert.equal(readFileSync(at("far/report.md"), "utf8"), "# Report\n");
  await editCall(commands, site, { cmd: "redo" });
  assert.deepEqual(await listed(site), ["far/final.md", "site/a.md"]);
});

test("a rename made through another project is followed too", async () => {
  const { at, site, other, state, commands } = setUp();
  await dropOn(commands, site, [at("far/deep/x.md")]);
  state.addFolder(other, at("far"));
  await editCall(commands, other, { cmd: "rename", entry: { folderId: other.folders[0]!.id, relPath: "deep/x.md" }, name: "z.md" });
  assert.deepEqual(site.folders[1]!.only, ["z.md"]);
});

test("new files, folders and copies in such a folder are in the project", async () => {
  const { at, site, commands, listed } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const far = site.folders[1]!;
  const parent = { folderId: far.id, relPath: "" };
  await editCall(commands, site, { cmd: "create", parent, name: "new.md", kind: "file" });
  await editCall(commands, site, { cmd: "duplicate", entries: [{ folderId: far.id, relPath: "new.md" }] });
  await editCall(commands, site, { cmd: "create", parent, name: "notes", kind: "folder" });
  await editCall(commands, site, { cmd: "create", parent: { ...parent, relPath: "notes" }, name: "n.md", kind: "file" });
  await editCall(commands, site, { cmd: "copy", entries: [{ path: at("site/a.md") }], to: parent, keepBoth: false });
  const got = await listed(site);
  for (const rel of ["far/new.md", "far/notes/n.md", "far/a.md"]) assert.ok(got.includes(rel), rel);
  assert.equal(got.filter((p) => p.startsWith("far/new")).length, 2);
  assert.ok(!got.includes("far/neighbour.md"));
  // An undo takes the last one back, a redo brings it back into the list.
  await editCall(commands, site, { cmd: "undo" });
  assert.ok(!(await listed(site)).includes("far/a.md"));
  await editCall(commands, site, { cmd: "redo" });
  assert.ok((await listed(site)).includes("far/a.md"));
});

test("a file moved out and undone is back; one in the Trash that comes back is listed", async () => {
  const { at, site, commands, listed } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const far = site.folders[1]!;
  await editCall(commands, site, { cmd: "move", entries: [{ folderId: far.id, relPath: "report.md" }], to: { folderId: site.folders[0]!.id, relPath: "" } });
  assert.deepEqual(await listed(site), ["site/a.md", "site/report.md"]);
  await editCall(commands, site, { cmd: "undo" });
  assert.deepEqual(await listed(site), ["far/report.md", "site/a.md"]);
  renameSync(at("far/report.md"), at("away.md"));
  assert.deepEqual(await listed(site), ["site/a.md"]);
  renameSync(at("away.md"), at("far/report.md"));
  assert.deepEqual(await listed(site), ["far/report.md", "site/a.md"]);
});

test("links to a renamed single file are updated", async () => {
  const { at, site, commands } = setUp();
  writeFileSync(at("far/second.md"), "[r](./report.md)\n");
  await dropOn(commands, site, [at("far/report.md"), at("far/second.md")]);
  const answer = (await commands.run({ cmd: "file.rename", path: at("far/report.md"), name: "final.md", updateLinks: true })) as { links: LinksUpdate };
  assert.equal(answer.links.files.length, 1);
  assert.equal(readFileSync(at("far/second.md"), "utf8"), "[r](./final.md)\n");
});

test("the command line adds, lists and takes out a single file", async () => {
  const { at, state, site, opened, cli } = setUp();
  type Info = { folders: { path: string; only?: string[] }[] };
  assert.deepEqual((await cli<Info>("folder", "add", at("far/report.md"), "--project", "Site")).folders[1]!.only, ["report.md"]);
  assert.equal(opened.length, 0, "adding opens nothing");
  await cli("folder", "add", at("far/second.md"), "--project", "Site");
  await assert.rejects(cli("folder", "add", at("far/photo.heic"), "--project", "Site"), failsWith(/photo\.heic/, "not_supported"));
  await assert.rejects(cli("folder", "add", at("far/gone.md"), "--project", "Site"), failsWith(/Not found/, "not_found"));
  const list = await cli<{ path: string; files: number; only?: string[] }[]>("folder", "list", "Site");
  assert.deepEqual([list[1]!.files, list[1]!.only, list[0]!.only], [2, ["report.md", "second.md"], undefined]);
  const render = (name: string, data: unknown): string => (allCommands.find((c) => c.name === name)!.render as (d: unknown) => string)(data);
  assert.match(render("folder list", list), /far .*2 files.*only report\.md, second\.md/);
  assert.match(render("project show", await cli("project", "show", "Site")), /only report\.md, second\.md/);

  await cli("open", at("far/report.md"));
  await cli("open", at("far/second.md"));
  await cli("folder", "remove", at("far/report.md"), "--project", "Site");
  assert.deepEqual(site.folders[1]!.only, ["second.md"]);
  assert.deepEqual(state.session(site.id).value.tabs.map((t) => t.relPath), ["second.md"]);
  await assert.rejects(cli("folder", "remove", at("site/a.md"), "--project", "Site"), failsWith(/not a folder of project/));
  await cli("folder", "remove", at("far/second.md"), "--project", "Site");
  assert.equal(site.folders.length, 1);
});

test("stored projects from before, and a list this version can't read", () => {
  const { at, state, site } = setUp();
  const file = at("state/projects.json");
  const raw = JSON.parse(readFileSync(file, "utf8")) as { projects: { folders: object[] }[] };
  assert.ok(!("only" in raw.projects[0]!.folders[0]!));
  assert.equal(new AppState(state.home).project(site.id)!.folders[0]!.only, undefined);
  Object.assign(raw.projects[0]!.folders[0]!, { only: "a.md" });
  writeFileSync(file, JSON.stringify(raw));
  assert.equal(new AppState(state.home).project(site.id), undefined);
});

test("an open project follows single files and nothing else", async () => {
  const { at, state, site, commands } = setUp();
  await dropOn(commands, site, [at("far/report.md")]);
  const far = site.folders[1]!;
  const seen: string[] = [];
  const watcher = new FolderWatcher(far, (changes) => seen.push(...changes.map((c) => `${c.type} ${c.relPath}`)));
  const until = async (what: string): Promise<void> => {
    const end = Date.now() + 1200; // before the first look at everything
    while (!seen.includes(what) && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
    assert.ok(seen.includes(what), `${what} in ${seen.join(", ")}`);
  };
  const names = (): string[] => watcher.snapshot().files.map((f) => f.relPath);
  try {
    await watcher.ready;
    assert.deepEqual(names(), ["report.md"]);
    await new Promise((r) => setTimeout(r, 100));
    writeFileSync(at("far/neighbour.md"), "changed\n");
    writeFileSync(at("far/report.md"), "# Report, changed\n");
    await until("changed report.md");
    // Saved by replacing, as many editors do.
    writeFileSync(at("far/.tmp"), "# Replaced here\n");
    seen.length = 0;
    renameSync(at("far/.tmp"), at("far/report.md"));
    await until("changed report.md");
    assert.ok(!seen.some((s) => s.includes("neighbour")));
    assert.equal(watcher.outdated, false);
    state.addFile(site, at("far/second.md"));
    assert.equal(watcher.outdated, true);
    await watcher.recheck();
    assert.equal(watcher.outdated, false);
    assert.deepEqual(names(), ["report.md", "second.md"]);
    state.addFolder(site, at("far"));
    await watcher.recheck();
    assert.deepEqual(names(), ["deep/x.md", "neighbour.md", "report.md", "second.md"]);
  } finally {
    watcher.close();
  }
});

test("a document added by itself finds the pictures next to it, without bringing them into the project", () => {
  const { state, site, at } = setUp();
  const { folderId } = state.addFile(site, at("far/report.md"));
  assert.equal(addressIn(site.folders, at("far/photo.heic")), null);
  assert.deepEqual(pictureIn(site.folders, at("far/photo.heic")), { folderId, relPath: "photo.heic" });
  assert.equal(pictureIn(site.folders, at("elsewhere/photo.heic")), null);
});

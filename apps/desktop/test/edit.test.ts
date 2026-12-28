import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseCommandLine } from "../src/cli/parse";
import type { CommandContext } from "../src/main/commands/handlers";
import { contentHandlers } from "../src/main/commands/content";
import { openFile } from "../src/main/commands/core";
import { editHandlers } from "../src/main/commands/edit";
import { editCommands } from "../src/cli/commands/edit";
import { clearUndone } from "../src/main/edit/actions";
import { editCall } from "../src/main/edit/calls";
import { createFile, moveEntry } from "../src/main/edit/disk";
import { isOwnWrite } from "../src/main/edit/ownWrites";
import { FolderWatcher } from "../src/main/folderWatcher";
import { foldersContaining } from "../src/main/match";
import { AppState } from "../src/main/state";
import { addGroup } from "../src/main/tabGroups";
import { fileId, type Project } from "../src/shared/contract";
import type { EditCall, EditCallAnswer, EditRequest } from "../src/shared/requests/edit";
import { MARKS_KEY, READ_KEY } from "../src/shared/shelfKeys";
import { isReadState, isUnread } from "../src/shared/unread";
import { APP_FOLDER, isAppTab } from "../src/shared/pages";
import { SETTINGS_FILE_ADDRESS } from "../src/shared/settingsAddress";
import { SETTINGS } from "../src/main/settings";

/** Two projects, the second closed and holding a folder of the first. */
function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-edit-")));
  const state = new AppState(join(root, "state"));
  const site = join(root, "site");
  mkdirSync(join(site, "docs"), { recursive: true });
  writeFileSync(join(site, "a.md"), "# A\n");
  writeFileSync(join(site, "docs/b.md"), "# B\n");
  const project = state.addProject([site], "Site");
  // Closed, showing the same folder.
  const other = state.addProject([site], "Mirror");
  const folder = project.folders[0]!;
  const ctx = {
    state,
    find: (key: string) => (key === "Mirror" ? other : project),
    locate(path: string) {
      const m = foldersContaining([project], path).find((x) => x.relPath !== "")!;
      return { project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    pathOf: (p: Project, file: { folderId: string; relPath: string }) => join(p.folders.find((f) => f.id === file.folderId)!.path, file.relPath),
    windows: { isOpen: () => false, forProject: () => undefined, updateTitle() {} },
  } as unknown as CommandContext;
  const call = <C extends EditCall>(c: C): Promise<EditCallAnswer[C["cmd"]]> => editCall(ctx, project, c);
  const cli = <T>(r: EditRequest): Promise<T> =>
    Promise.resolve((editHandlers as unknown as Record<string, (r: EditRequest, c: CommandContext) => T | Promise<T>>)[r.cmd]!(r, ctx));
  const at = (rel: string) => join(site, rel);
  const file = (relPath: string) => ({ folderId: folder.id, relPath });
  return { root, state, project, other, folder, ctx, call, cli, at, file, site };
}

test("new files and folders never replace anything; folders on the way are made", async () => {
  const { call, cli, at, file } = setUp();
  await call({ cmd: "create", parent: file(""), name: "notes/2026/today.md", kind: "file", text: "hi\n" });
  assert.equal(readFileSync(at("notes/2026/today.md"), "utf8"), "hi\n");
  await assert.rejects(call({ cmd: "create", parent: file(""), name: "a.md", kind: "file" }), /already there/);
  assert.equal(readFileSync(at("a.md"), "utf8"), "# A\n");
  await cli({ cmd: "file.mkdir", path: at("empty") });
  assert.ok(statSync(at("empty")).isDirectory());
  for (const bad of ["", ".", "..", "x\0y", "n".repeat(256)]) {
    await assert.rejects(call({ cmd: "create", parent: file(""), name: bad, kind: "file" }), Error, JSON.stringify(bad));
  }
});

test("a folder made here stays listed while empty; show all lists every file, noise stays hidden", async () => {
  const { call, at, file } = setUp();
  await call({ cmd: "create", parent: file(""), name: "drafts", kind: "folder" });
  mkdirSync(at("node_modules/x"), { recursive: true });
  writeFileSync(at("node_modules/x/c.md"), "x");
  writeFileSync(at("run.sh"), "echo");
  mkdirSync(at("plain-empty"));
  let [listing] = await call({ cmd: "listing" });
  assert.deepEqual(listing!.emptyFolders, ["drafts"]);
  assert.ok(!listing!.files.some((f) => f.relPath === "run.sh"));
  [listing] = await call({ cmd: "show-all", on: true });
  assert.ok(listing!.files.some((f) => f.relPath === "run.sh"));
  assert.deepEqual(listing!.emptyFolders, ["drafts", "plain-empty"]);
  assert.ok(!listing!.files.some((f) => f.relPath.startsWith("node_modules")));
  [listing] = await call({ cmd: "show-all", on: false });
  assert.deepEqual(listing!.emptyFolders, ["drafts"]);
});

test("the watcher lists empty kept folders, all files on request, and marks our own saves", async () => {
  const { call, at, file, folder } = setUp();
  let all = false;
  const seen: { own?: boolean; relPath: string; type: string }[][] = [];
  const watcher = new FolderWatcher(folder, (c) => seen.push(c), () => ({ all, kept: new Set(["kept"]) }));
  try {
    await watcher.ready;
    mkdirSync(at("kept"));
    writeFileSync(at("tool.sh"), "x");
    await watcher.recheck();
    assert.deepEqual(watcher.snapshot().emptyFolders, ["kept"]);
    assert.ok(!watcher.snapshot().files.some((f) => f.relPath === "tool.sh"));
    all = true;
    await watcher.recheck();
    assert.ok(watcher.snapshot().files.some((f) => f.relPath === "tool.sh"));
    const read = await call({ cmd: "read", entry: file("a.md") });
    await call({ cmd: "save", entry: file("a.md"), text: "# A saved\n", version: read.version });
    await watcher.recheck();
    const change = seen.flat().find((c) => c.relPath === "a.md" && c.type === "changed");
    assert.equal(change?.own, true, "our own save is marked");
    writeFileSync(at("a.md"), "# changed elsewhere\n");
    seen.length = 0;
    await watcher.recheck();
    assert.equal(seen.flat().find((c) => c.relPath === "a.md")?.own, undefined, "a change made elsewhere is not");
    // A rename's removal and arrival are ours too: the window that followed the
    // move neither shows the file as gone nor reads it again.
    seen.length = 0;
    await call({ cmd: "rename", entry: file("docs"), name: "guide" });
    await watcher.recheck();
    const moved = seen.flat().filter((c) => c.type !== "changed");
    assert.deepEqual(moved.map((c) => [c.type, c.relPath, c.own]).sort(), [["added", "guide/b.md", true], ["removed", "docs/b.md", true]]);
    seen.length = 0;
    renameSync(at("a.md"), at("a2.md"));
    await watcher.recheck();
    assert.ok(seen.flat().every((c) => c.own === undefined), "a rename made elsewhere is not");
  } finally {
    watcher.close();
  }
});

test("a change of capitals only is a rename, on a disk that ignores case", async () => {
  const { call, at, file } = setUp();
  await call({ cmd: "rename", entry: file("a.md"), name: "A.md" });
  assert.ok(readdirSync(at("")).includes("A.md"));
  assert.ok(!readdirSync(at("")).includes("a.md"));
  assert.equal(readFileSync(at("A.md"), "utf8"), "# A\n");
});

test("a name taken between the check and the write is never replaced", async () => {
  const { at } = setUp();
  writeFileSync(at("taken.md"), "keep me");
  await assert.rejects(moveEntry(at("a.md"), at("taken.md")), /already there/);
  await assert.rejects(createFile(at("taken.md"), Buffer.from("new")));
  assert.equal(readFileSync(at("taken.md"), "utf8"), "keep me");
  assert.ok(existsSync(at("a.md")));
});

test("a link is saved through to its target; renamed and trashed as the link itself", async () => {
  const { call, at, file, root } = setUp();
  const outside = join(root, "elsewhere");
  mkdirSync(outside);
  writeFileSync(join(outside, "real.md"), "real\n");
  symlinkSync(join(outside, "real.md"), at("link.md"));
  const read = await call({ cmd: "read", entry: file("link.md") });
  const saved = await call({ cmd: "save", entry: file("link.md"), text: "through\n", version: read.version });
  assert.equal(saved.kind, "saved");
  assert.ok(lstatSync(at("link.md")).isSymbolicLink(), "still a link");
  assert.equal(readFileSync(join(outside, "real.md"), "utf8"), "through\n");
  await call({ cmd: "rename", entry: file("link.md"), name: "link2.md" });
  assert.ok(lstatSync(at("link2.md")).isSymbolicLink());
  assert.equal(readlinkSync(at("link2.md")), join(outside, "real.md"));
  await call({ cmd: "trash", entries: [file("link2.md")], recursive: false });
  assert.ok(!existsSync(at("link2.md")));
  assert.equal(readFileSync(join(outside, "real.md"), "utf8"), "through\n", "the target stays");
});

test("nothing is written outside the project folders", async () => {
  const { cli, call, at, root, file } = setUp();
  const outside = join(root, "elsewhere");
  mkdirSync(outside);
  await assert.rejects(cli({ cmd: "file.new", path: join(outside, "x.md") }), /in no project/);
  await assert.rejects(cli({ cmd: "file.new", path: `${at("docs")}/../../elsewhere/y.md` }), /in no project/);
  await assert.rejects(call({ cmd: "create", parent: file("../elsewhere"), name: "z.md", kind: "file" }));
  // A link inside a folder the sidebar skips is not the user's shown link.
  mkdirSync(at("node_modules"));
  symlinkSync(outside, at("node_modules/out"));
  await assert.rejects(cli({ cmd: "file.new", path: at("node_modules/out/w.md") }), /does not change files inside/);
  // Too many links deep: the sidebar does not follow them either.
  // hop3/in -> hop2, hop2/in -> hop1, hop1/in -> outside: four links on the way.
  let prev = outside;
  for (let i = 1; i <= 3; i++) {
    const next = join(root, `hop${i}`);
    mkdirSync(next);
    symlinkSync(prev, join(next, "in"));
    prev = next;
  }
  symlinkSync(join(root, "hop3"), at("deep"));
  await assert.rejects(cli({ cmd: "file.new", path: at("deep/in/in/in/v.md") }), /link the sidebar does not follow/);
  // Three are fine: the sidebar shows that folder, so it is the user's own link.
  await cli({ cmd: "file.new", path: at("deep/in/in/shown.md") });
  assert.ok(existsSync(join(root, "hop1/shown.md")));
  assert.deepEqual(readdirSync(outside), [], "nothing reached the outside folder");
});

test("a folder can't go into itself; project folders can't be renamed, moved or deleted", async () => {
  const { call, cli, at, file, site, state } = setUp();
  mkdirSync(at("docs/inner"));
  await assert.rejects(call({ cmd: "move", entries: [file("docs")], to: file("docs/inner") }), /into itself/);
  await assert.rejects(call({ cmd: "move", entries: [file("docs")], to: file("docs") }), /into itself/);
  await assert.rejects(call({ cmd: "copy", entries: [file("docs")], to: file("docs/inner"), keepBoth: true }), /into itself/);
  await assert.rejects(cli({ cmd: "file.rename", path: site, name: "x", updateLinks: false }), /project folder/);
  await assert.rejects(cli({ cmd: "file.delete", paths: [site], recursive: true }), /project folder/);
  await assert.rejects(cli({ cmd: "file.move", paths: [site], to: at("docs"), updateLinks: false }), /project folder/);
  // Another project's folder, even seen from this one.
  state.addProject([at("docs")], "Docs");
  await assert.rejects(call({ cmd: "rename", entry: file("docs"), name: "guide" }), /project folder/);
  await assert.rejects(call({ cmd: "trash", entries: [file("docs")], recursive: true }), /project folder/);
  assert.ok(existsSync(at("docs/b.md")));
});

test("a save keeps the BOM, line endings, permissions, extended attributes and hard links", async () => {
  const { call, at, file } = setUp();
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  writeFileSync(at("win.md"), Buffer.concat([bom, Buffer.from("one\r\ntwo\r\n")]));
  chmodSync(at("win.md"), 0o750);
  if (process.platform === "darwin") execFileSync("/usr/bin/xattr", ["-w", "com.example.tag", "kept", at("win.md")]);
  const read = await call({ cmd: "read", entry: file("win.md") });
  assert.equal(read.text, "one\ntwo\n");
  assert.deepEqual(read.format, { bom: true, eol: "\r\n", mixed: false });
  await call({ cmd: "save", entry: file("win.md"), text: "one\ntwo\nthree\n", version: read.version });
  assert.deepEqual(readFileSync(at("win.md")), Buffer.concat([bom, Buffer.from("one\r\ntwo\r\nthree\r\n")]));
  assert.equal(statSync(at("win.md")).mode & 0o777, 0o750);
  if (process.platform === "darwin") assert.equal(execFileSync("/usr/bin/xattr", ["-p", "com.example.tag", at("win.md")], { encoding: "utf8" }).trim(), "kept");
  // Mixed endings are written back as they are.
  writeFileSync(at("mixed.md"), "a\r\nb\nc");
  const mixed = await call({ cmd: "read", entry: file("mixed.md") });
  await call({ cmd: "save", entry: file("mixed.md"), text: `${mixed.text}d`, version: mixed.version });
  assert.equal(readFileSync(at("mixed.md"), "utf8"), "a\r\nb\ncd");
  // A CR alone among CRLF endings is mixed too: written as "\r\n" it would add a line break.
  writeFileSync(at("lone.md"), "a\r\nb\r more\r\nc\r\n");
  const lone = await call({ cmd: "read", entry: file("lone.md") });
  assert.equal(lone.format.mixed, true);
  await call({ cmd: "save", entry: file("lone.md"), text: `${lone.text}d\r\n`, version: lone.version });
  assert.equal(readFileSync(at("lone.md"), "utf8"), "a\r\nb\r more\r\nc\r\nd\r\n");
  // A hard link keeps sharing the text.
  linkSync(at("a.md"), at("hard.md"));
  const hard = await call({ cmd: "read", entry: file("a.md") });
  await call({ cmd: "save", entry: file("a.md"), text: "both\n", version: hard.version });
  assert.equal(readFileSync(at("hard.md"), "utf8"), "both\n");
  assert.equal(statSync(at("a.md")).ino, statSync(at("hard.md")).ino);
  // Not UTF-8: read only, with the reason.
  writeFileSync(at("latin.md"), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  assert.match((await call({ cmd: "read", entry: file("latin.md") })).readOnly ?? "", /not UTF-8/);
  // No temp file is left next to the saved ones.
  assert.ok(!readdirSync(at("")).some((n) => n.includes(".filemark-")));
});

test("the version check uses the content: same size and time but other text is a conflict", async () => {
  const { call, at, file } = setUp();
  const read = await call({ cmd: "read", entry: file("a.md") });
  const before = statSync(at("a.md"));
  writeFileSync(at("a.md"), "# Z\n");
  utimesSync(at("a.md"), before.atime, before.mtime);
  const answer = await call({ cmd: "save", entry: file("a.md"), text: "mine\n", version: read.version });
  assert.equal(answer.kind, "conflict");
  assert.equal(answer.kind === "conflict" && answer.disk?.text, "# Z\n");
  assert.equal(readFileSync(at("a.md"), "utf8"), "# Z\n", "nothing written");
  // Only the time changed: the text is the same, so it saves.
  const again = await call({ cmd: "read", entry: file("a.md") });
  utimesSync(at("a.md"), new Date(), new Date(Date.now() + 5000));
  assert.equal((await call({ cmd: "save", entry: file("a.md"), text: "mine\n", version: again.version })).kind, "saved");
  // A new file never replaces one.
  assert.equal((await call({ cmd: "save", entry: file("a.md"), text: "new\n", version: null })).kind, "conflict");
});

test("our own save is not unread", async () => {
  const { call, state, project, file, at } = setUp();
  const shelf = state.shelf(project.id);
  shelf.value[READ_KEY] = { since: 0, read: {} };
  const read = await call({ cmd: "read", entry: file("a.md") });
  await call({ cmd: "save", entry: file("a.md"), text: "x\n", version: read.version });
  const s = statSync(at("a.md"));
  const readState = shelf.value[READ_KEY];
  assert.ok(isReadState(readState));
  assert.equal(isUnread({ ...file("a.md"), name: "a.md", size: s.size, mtimeMs: s.mtimeMs }, readState), false);
  assert.ok(isOwnWrite(at("a.md"), s.size, s.mtimeMs));
});

test("copies get free names; a plain copy over a taken name is refused", async () => {
  const { call, cli, at, file } = setUp();
  await call({ cmd: "duplicate", entries: [file("a.md")] });
  await call({ cmd: "duplicate", entries: [file("a.md")] });
  assert.ok(existsSync(at("a copy.md")) && existsSync(at("a copy 2.md")));
  await call({ cmd: "duplicate", entries: [file("docs")] });
  assert.equal(readFileSync(at("docs copy/b.md"), "utf8"), "# B\n");
  writeFileSync(at("docs/a.md"), "other");
  await assert.rejects(cli({ cmd: "file.copy", paths: [at("a.md")], to: at("docs") }), /already there/);
  assert.equal(readFileSync(at("docs/a.md"), "utf8"), "other");
  await call({ cmd: "copy", entries: [file("a.md")], to: file("docs"), keepBoth: true });
  assert.ok(existsSync(at("docs/a copy.md")));
});

test("delete goes to the test home's trash; a full folder needs --recursive", async () => {
  const { cli, at } = setUp();
  await assert.rejects(cli({ cmd: "file.delete", paths: [at("docs")], recursive: false }), /--recursive/);
  assert.ok(existsSync(at("docs/b.md")));
  const r = await cli<{ changes: { op: string; to: string }[] }>({ cmd: "file.delete", paths: [at("docs")], recursive: true });
  assert.ok(!existsSync(at("docs")));
  assert.ok(r.changes[0]!.to.startsWith(join(testHome, "test-trash")));
  assert.equal(readFileSync(join(r.changes[0]!.to, "b.md"), "utf8"), "# B\n");
  assert.match(readFileSync(join(testHome, "outside.jsonl"), "utf8"), /"trash"/);
});

test("file write: --create to make a file, refused over unsaved text unless --force", async () => {
  const { cli, call, at, file } = setUp();
  await assert.rejects(cli({ cmd: "file.write", path: at("new.md"), text: "x", create: false, force: false }), /--create/);
  await cli({ cmd: "file.write", path: at("new.md"), text: "made\n", create: true, force: false });
  assert.equal(readFileSync(at("new.md"), "utf8"), "made\n");
  await call({ cmd: "unsaved-set", entry: file("new.md"), text: "typed", version: null });
  await assert.rejects(cli({ cmd: "file.write", path: at("new.md"), text: "cli\n", create: false, force: false }), /--force/);
  assert.equal(readFileSync(at("new.md"), "utf8"), "made\n");
  await cli({ cmd: "file.write", path: at("new.md"), text: "cli\n", create: false, force: true });
  assert.equal(readFileSync(at("new.md"), "utf8"), "cli\n");
  assert.equal((await call({ cmd: "unsaved-get", entry: file("new.md") }))?.text, "typed", "the window's text stays");
});

test("tabs, groups, stars, folds and unsaved text follow a rename, also in a closed project and inside a moved folder", async () => {
  const { call, state, project, other, file, at } = setUp();
  const s = state.session(project.id).value;
  s.tabs = [file("docs/b.md"), file("a.md")];
  s.active = file("docs/b.md");
  s.scroll = { [fileId(file("docs/b.md"))]: 120 };
  addGroup(s, "Review", { tabs: [file("docs/b.md")], active: file("docs/b.md"), pinned: [], preview: null });
  const shelf = state.shelf(project.id);
  shelf.value[MARKS_KEY] = { [fileId(file("docs/b.md"))]: { starred: true } };
  shelf.value[`folds:${fileId(file("docs/b.md"))}`] = [3];
  shelf.value.editing = [`right\n${fileId(file("docs/b.md"))}`];
  shelf.value["lib:recent"] = [fileId(file("docs/b.md")), fileId(file("docsx/b.md"))];
  await call({ cmd: "unsaved-set", entry: file("docs/b.md"), text: "typed", version: null });
  const mirror = other.folders[0]!;
  state.session(other.id).value.tabs = [{ folderId: mirror.id, relPath: "docs/b.md" }];
  state.shelf(other.id).value[MARKS_KEY] = { [`${mirror.id}:docs/b.md`]: { starred: true } };

  await call({ cmd: "rename", entry: file("docs"), name: "guide" });
  const moved = file("guide/b.md");
  const after = state.session(project.id).value;
  assert.deepEqual(after.tabs, [moved, file("a.md")]);
  assert.deepEqual(after.active, moved);
  assert.deepEqual(after.scroll, { [fileId(moved)]: 120 });
  assert.ok(JSON.stringify(after).includes(`"relPath":"guide/b.md"`) && !JSON.stringify(after).includes("docs/b.md"), "every group follows");
  assert.deepEqual(shelf.value[MARKS_KEY], { [fileId(moved)]: { starred: true } });
  assert.deepEqual(shelf.value[`folds:${fileId(moved)}`], [3]);
  assert.deepEqual(shelf.value.editing, [`right\n${fileId(moved)}`], "the side a file is edited on");
  assert.deepEqual(shelf.value["lib:recent"], [fileId(moved), fileId(file("docsx/b.md"))], "a look-alike id is left alone");
  assert.equal((await call({ cmd: "unsaved-get", entry: moved }))?.text, "typed");
  // The closed project that shows the same folder follows too.
  assert.deepEqual(state.session(other.id).value.tabs, [{ folderId: mirror.id, relPath: "guide/b.md" }]);
  assert.deepEqual(state.shelf(other.id).value[MARKS_KEY], { [`${mirror.id}:guide/b.md`]: { starred: true } });
  // A file moved: its tab moves with it.
  await call({ cmd: "move", entries: [file("guide/b.md")], to: file("") });
  assert.deepEqual(state.session(project.id).value.tabs, [file("b.md"), file("a.md")]);
  assert.ok(existsSync(at("b.md")));
});

test("a rename lists the links that now lead nowhere; --update-links changes them", async () => {
  const { cli, at } = setUp();
  writeFileSync(at("index.md"), "See [B](docs/b.md) and [A](./a.md).\n");
  type Moved = { links?: { count: number; written: boolean; files: { path: string; fixes: { line: number; from: string; to: string }[] }[] } };
  const listed = await cli<Moved>({ cmd: "file.rename", path: at("docs/b.md"), name: "beta.md", updateLinks: false });
  assert.equal(listed.links?.written, false);
  assert.deepEqual(listed.links?.files[0]?.fixes, [{ line: 1, from: "docs/b.md", to: "docs/beta.md" }]);
  assert.equal(readFileSync(at("index.md"), "utf8"), "See [B](docs/b.md) and [A](./a.md).\n", "only listed");
  const changed = await cli<Moved>({ cmd: "file.rename", path: at("a.md"), name: "alpha.md", updateLinks: true });
  assert.equal(changed.links?.written, true);
  assert.equal(readFileSync(at("index.md"), "utf8"), "See [B](docs/b.md) and [A](./alpha.md).\n");
});

test("open follows the sidebar: any file while all files show, else it says how to show them", async () => {
  const { call, ctx, at } = setUp();
  writeFileSync(at("tool.ts"), "export {};\n");
  const sent: unknown[] = [];
  const c = { ...ctx, windows: { ...ctx.windows, openProject: () => ({ send: (e: unknown) => sent.push(e) }) }, waitForSession: async () => true } as unknown as CommandContext;
  await assert.rejects(openFile(c, at("tool.ts"), {}, false), /show all files: filemark file show-all Site/);
  assert.equal(sent.length, 0);
  await call({ cmd: "show-all", on: true });
  const opened = await openFile(c, at("tool.ts"), {}, false);
  assert.equal(opened.path, at("tool.ts"));
  assert.equal(sent.length, 1);
});

test("undo takes back the last rename, and the tabs come back with it", async () => {
  const { call, cli, state, project, file, at } = setUp();
  state.session(project.id).value.tabs = [file("a.md")];
  const r = await call({ cmd: "rename", entry: file("a.md"), name: "z.md" });
  assert.equal(r.undo, "Undo Rename");
  assert.deepEqual(state.session(project.id).value.tabs, [file("z.md")]);
  await cli({ cmd: "file.undo", project: "Site" });
  assert.ok(existsSync(at("a.md")) && !existsSync(at("z.md")));
  assert.deepEqual(state.session(project.id).value.tabs, [file("a.md")]);
  await call({ cmd: "create", parent: file(""), name: "tmp/new.md", kind: "file" });
  await call({ cmd: "undo" });
  assert.ok(!existsSync(at("tmp")), "a new file is taken back with the folder made for it");
  await assert.rejects(call({ cmd: "undo" }), /Nothing to undo/);
});

test("redo does again what undo took back; a new change ends it", async () => {
  const { call, state, project, file, at } = setUp();
  await call({ cmd: "create", parent: file(""), name: "x/new.md", kind: "file", text: "hi\n" });
  const undone = await call({ cmd: "undo" });
  assert.equal(undone.redo, "Redo New File");
  assert.ok(!existsSync(at("x")));
  const redone = await call({ cmd: "redo" });
  assert.equal(readFileSync(at("x/new.md"), "utf8"), "hi\n");
  assert.equal(redone.undo, "Undo New File");
  state.session(project.id).value.tabs = [file("a.md")];
  await call({ cmd: "rename", entry: file("a.md"), name: "b.md" });
  await call({ cmd: "undo" });
  await call({ cmd: "redo" });
  assert.ok(existsSync(at("b.md")) && !existsSync(at("a.md")));
  assert.deepEqual(state.session(project.id).value.tabs, [file("b.md")]);
  await call({ cmd: "undo" });
  await call({ cmd: "create", parent: file(""), name: "other.md", kind: "file" });
  await assert.rejects(call({ cmd: "redo" }), /Nothing to redo/);
});

test("undo leaves what was made when someone changed it since, and goes on with the step before", async () => {
  const { call, at, file } = setUp();
  const stays = async (why: string) => {
    await assert.rejects(call({ cmd: "undo" }), /was changed since/, why);
  };
  await call({ cmd: "rename", entry: file("a.md"), name: "z.md" });
  await call({ cmd: "create", parent: file(""), name: "made.md", kind: "file" });
  writeFileSync(at("made.md"), "THEIR TEXT");
  await stays("a new file with new text");
  assert.equal(readFileSync(at("made.md"), "utf8"), "THEIR TEXT");
  await call({ cmd: "create", parent: file(""), name: "deep/a/b.md", kind: "file" });
  writeFileSync(at("deep/a/other.md"), "THEIRS");
  await stays("a new folder with another file in it");
  assert.equal(readFileSync(at("deep/a/other.md"), "utf8"), "THEIRS");
  await call({ cmd: "copy", entries: [file("docs")], to: file("deep"), keepBoth: false });
  writeFileSync(at("deep/docs/b.md"), "# EDITED\n");
  await stays("a copy that was edited");
  assert.equal(readFileSync(at("deep/docs/b.md"), "utf8"), "# EDITED\n");
  // Same after a redo, and Finder's own note in a folder is not a change.
  await call({ cmd: "create", parent: file(""), name: "folder", kind: "folder" });
  writeFileSync(at("folder/.DS_Store"), "x");
  await call({ cmd: "undo" });
  await call({ cmd: "redo" });
  writeFileSync(at("folder/new.md"), "THEIRS");
  await stays("a folder brought back by redo");
  await call({ cmd: "undo" });
  assert.ok(existsSync(at("a.md")) && !existsSync(at("z.md")), "the rename before them is taken back");
});

test("several at once: a taken name moves and copies nothing", async () => {
  const { call, at, file } = setUp();
  writeFileSync(at("one.md"), "1");
  mkdirSync(at("arch"));
  writeFileSync(at("arch/a.md"), "THEIRS");
  mkdirSync(at("two"));
  writeFileSync(at("two/one.md"), "2");
  for (const how of [{ cmd: "move" }, { cmd: "copy", keepBoth: false }] as const) {
    await assert.rejects(call({ ...how, entries: [file("one.md"), file("a.md")], to: file("arch") }), /already there/);
    await assert.rejects(call({ ...how, entries: [file("one.md"), file("two/one.md")], to: file("arch") }), /already there/, "two of the same name");
  }
  assert.deepEqual(readdirSync(at("arch")), ["a.md"]);
  assert.ok(existsSync(at("one.md")) && existsSync(at("two/one.md")));
});

test("several at once, stopped half way: what moved is followed and can be undone", async () => {
  const { call, state, project, at, file } = setUp();
  mkdirSync(at("arch"));
  mkdirSync(at("shut"));
  writeFileSync(at("shut/c.md"), "c");
  chmodSync(at("shut"), 0o555);
  state.session(project.id).value.tabs = [file("a.md")];
  try {
    await call({ cmd: "unsaved-set", entry: file("a.md"), text: "MINE", version: null });
    await assert.rejects(call({ cmd: "move", entries: [file("a.md"), file("shut/c.md")], to: file("arch") }), /1 of 2 moved, then it stopped/);
    assert.ok(existsSync(at("arch/a.md")) && existsSync(at("shut/c.md")));
    assert.deepEqual(state.session(project.id).value.tabs, [file("arch/a.md")]);
    assert.deepEqual((await call({ cmd: "unsaved-list" })).map((u) => u.file.relPath), ["arch/a.md"]);
    await call({ cmd: "undo" });
    assert.ok(existsSync(at("a.md")) && !existsSync(at("arch/a.md")));
  } finally {
    chmodSync(at("shut"), 0o755);
  }
});

test("a copy from outside by the command line is undone like any other", async () => {
  const { cli, call, root, at, file } = setUp();
  writeFileSync(join(root, "far.txt"), "far");
  await call({ cmd: "create", parent: file(""), name: "before.md", kind: "file" });
  await cli({ cmd: "file.copy", paths: [join(root, "far.txt")], to: at("docs") });
  assert.ok(existsSync(at("docs/far.txt")));
  await cli({ cmd: "file.undo", project: "Site" });
  assert.ok(!existsSync(at("docs/far.txt")) && existsSync(at("before.md")));
});

test("what an undo took back before a restart goes to the Trash, not lost in the app's folder", async () => {
  const { call, state, file } = setUp();
  await call({ cmd: "create", parent: file(""), name: "back.md", kind: "file", text: "text\n" });
  const undone = await call({ cmd: "undo" });
  const held = undone.changes.find((ch) => ch.op === "trashed")!;
  assert.ok(existsSync(held.trash));
  await clearUndone(state.home);
  assert.ok(!existsSync(held.trash));
  assert.deepEqual(readdirSync(join(state.home, "undone")), []);
});

test("a Finder drop copies from outside the project, never writes outside; a new file can hold bytes", async () => {
  const { call, at, file, root } = setUp();
  const outside = join(root, "desktop");
  mkdirSync(join(outside, "pics"), { recursive: true });
  writeFileSync(join(outside, "pics/p.png"), Buffer.from([1, 2, 3]));
  const r = await call({ cmd: "copy", entries: [{ path: join(outside, "pics") }], to: file("docs"), keepBoth: true });
  assert.equal(r.changes[0]!.op, "copied");
  assert.deepEqual(readFileSync(at("docs/pics/p.png")), Buffer.from([1, 2, 3]));
  await assert.rejects(call({ cmd: "duplicate", entries: [{ path: join(outside, "pics") }] }));
  await assert.rejects(call({ cmd: "move", entries: [{ path: join(outside, "pics") }], to: file("docs") }));
  assert.ok(existsSync(join(outside, "pics/p.png")), "the source stays");
  await call({ cmd: "create", parent: file("docs"), name: "assets/paste.png", kind: "file", data: Buffer.from([9, 8]).toString("base64") });
  assert.deepEqual(readFileSync(at("docs/assets/paste.png")), Buffer.from([9, 8]));
  await assert.rejects(call({ cmd: "create", parent: file(""), name: "y.md", kind: "file", text: "t", data: "AA==" }));
});

test("page tabs and look-alike ids are left alone by a move", async () => {
  const { call, state, project, file } = setUp();
  const page = { folderId: APP_FOLDER, relPath: "settings" };
  state.session(project.id).value.tabs = [page, SETTINGS_FILE_ADDRESS, file("a.md")];
  await call({ cmd: "rename", entry: file("a.md"), name: "z.md" });
  const tabs = state.session(project.id).value.tabs;
  assert.deepEqual(tabs, [page, SETTINGS_FILE_ADDRESS, file("z.md")]);
  assert.deepEqual(tabs.map(isAppTab), [true, true, false]);
});

test("settings.jsonc is read, edited and saved with the version check, and nothing else", async () => {
  const { call, cli, state, file, ctx } = setUp();
  const path = state.settings.path;
  writeFileSync(path, "{\n  // mine\n}\n");
  state.settings.reload();
  const read = await call({ cmd: "read", entry: SETTINGS_FILE_ADDRESS });
  assert.equal(read.text, "{\n  // mine\n}\n");
  assert.equal(read.file.path, path);
  const saved = await call({ cmd: "save", entry: SETTINGS_FILE_ADDRESS, text: '{\n  // mine\n  "editor.font-size": 15\n}\n', version: read.version });
  assert.equal(saved.kind, "saved");
  assert.match(readFileSync(path, "utf8"), /font-size": 15/);
  // Saved over an old version: nothing written.
  const stale = await call({ cmd: "save", entry: SETTINGS_FILE_ADDRESS, text: "{}\n", version: read.version });
  assert.equal(stale.kind, "conflict");
  assert.match(readFileSync(path, "utf8"), /font-size": 15/);
  // Unsaved text is kept like a file's.
  await call({ cmd: "unsaved-set", entry: SETTINGS_FILE_ADDRESS, text: "{ typed", version: null });
  assert.equal((await call({ cmd: "unsaved-get", entry: SETTINGS_FILE_ADDRESS }))?.text, "{ typed");
  await call({ cmd: "unsaved-delete", entry: SETTINGS_FILE_ADDRESS });
  // Never renamed, moved, trashed, copied, made into, or another file of the data folder.
  const refused = /can only be read, edited and saved/;
  await assert.rejects(call({ cmd: "rename", entry: SETTINGS_FILE_ADDRESS, name: "x.jsonc" }), refused);
  await assert.rejects(call({ cmd: "move", entries: [SETTINGS_FILE_ADDRESS], to: file("") }), refused);
  await assert.rejects(call({ cmd: "trash", entries: [SETTINGS_FILE_ADDRESS], recursive: true }), refused);
  await assert.rejects(call({ cmd: "duplicate", entries: [SETTINGS_FILE_ADDRESS] }), refused);
  await assert.rejects(call({ cmd: "create", parent: SETTINGS_FILE_ADDRESS, name: "x", kind: "file" }), refused);
  for (const relPath of ["settings.schema.json", "../settings.jsonc", "storage/global.json", "", "settings"]) {
    await assert.rejects(call({ cmd: "read", entry: { folderId: APP_FOLDER, relPath } }), Error, relPath);
    await assert.rejects(call({ cmd: "save", entry: { folderId: APP_FOLDER, relPath }, text: "x", version: null }), Error, relPath);
  }
  await assert.rejects(cli({ cmd: "file.rename", path: path, name: "x.jsonc", updateLinks: false }), /in no project/);
  assert.ok(existsSync(path) && !existsSync(join(state.home, "x")));

  // An app write that comes while the editor saves waits for it and lands on top.
  const now = await call({ cmd: "read", entry: SETTINGS_FILE_ADDRESS });
  const spec = SETTINGS.find((x) => x.name === "sidebar.folders-first")!;
  const flipped = !spec.read(state.settings.stored);
  const saving = call({ cmd: "save", entry: SETTINGS_FILE_ADDRESS, text: now.text.replace("// mine", "// saved by the editor"), version: now.version });
  let written = false;
  const waited = state.settings.write(new Map([[spec, flipped]])).then(() => (written = true));
  assert.equal(written, false, "not reported as written while the save is under way");
  assert.equal((await saving).kind, "saved", "the app's write did not change the version under the save");
  await waited;
  const text = readFileSync(path, "utf8");
  assert.match(text, /saved by the editor/);
  assert.match(text, /folders-first/);
  assert.equal(spec.read(state.settings.stored), flipped);

  // The editor saves a mistake: the waiting change fails, and the file's problems say so.
  const last = await call({ cmd: "read", entry: SETTINGS_FILE_ADDRESS });
  const broken = call({ cmd: "save", entry: SETTINGS_FILE_ADDRESS, text: "{ oops", version: last.version });
  const refusedWrite = state.settings.write(new Map([[spec, !flipped]]));
  assert.equal((await broken).kind, "saved");
  await assert.rejects(refusedWrite, /has a mistake/);
  // `filemark settings set` waits the same way and fails (exit 1) when its change was not written.
  writeFileSync(path, "{}\n");
  state.settings.reload();
  const fresh = await call({ cmd: "read", entry: SETTINGS_FILE_ADDRESS });
  const again = call({ cmd: "save", entry: SETTINGS_FILE_ADDRESS, text: "{ oops", version: fresh.version });
  const setting = Promise.resolve(contentHandlers["settings.set"]({ cmd: "settings.set", name: spec.name, value: String(!flipped) }, ctx));
  await again;
  await assert.rejects(setting, /has a mistake/);
  assert.equal(readFileSync(path, "utf8"), "{ oops");
  assert.match(state.settings.status().errors[0]!.reason, /not written/);
});

test("unsaved text is on disk at once, so it survives a crash", async () => {
  const { call, state, project, file } = setUp();
  await call({ cmd: "unsaved-set", entry: file("a.md"), text: "typed before the crash", version: null });
  const onDisk = JSON.parse(readFileSync(join(state.home, "unsaved", `${project.id}.json`), "utf8")) as Record<string, { text: string }>;
  assert.equal(onDisk[fileId(file("a.md"))]?.text, "typed before the crash");
  await call({ cmd: "unsaved-delete", entry: file("a.md") });
  assert.deepEqual(await call({ cmd: "unsaved-list" }), []);
});

test("headless Terminal, Open With and Share are recorded, not shown", async () => {
  const { cli, at } = setUp();
  const t = await cli<{ path: string }>({ cmd: "file.terminal", path: at("docs/b.md") });
  assert.equal(t.path, at("docs"));
  await cli({ cmd: "file.open-with", path: at("a.md"), list: false });
  const lines = readFileSync(join(testHome, "outside.jsonl"), "utf8");
  assert.match(lines, /"terminal"/);
  assert.match(lines, /"open-with"/);
});

test("the command line parses the edit commands", () => {
  const request = (...words: string[]) => {
    const parsed = parseCommandLine(words);
    assert.equal(parsed.kind, "request");
    return parsed.kind === "request" ? parsed.request : null;
  };
  assert.deepEqual(request("file", "delete", "/w/docs", "--recursive"), { cmd: "file.delete", paths: ["/w/docs"], recursive: true });
  assert.deepEqual(request("file", "delete", "/w/docs"), { cmd: "file.delete", paths: ["/w/docs"], recursive: false });
  assert.deepEqual(request("file", "move", "/w/a.md", "/w/b.md", "/w/done"), { cmd: "file.move", paths: ["/w/a.md", "/w/b.md"], to: "/w/done", updateLinks: false });
  assert.deepEqual(request("file", "rename", "/w/a.md", "b.md", "--update-links"), { cmd: "file.rename", path: "/w/a.md", name: "b.md", updateLinks: true });
  assert.throws(() => request("file", "move", "/w/a.md"), /folder it goes into/);
  assert.deepEqual(request("file", "show-all", "Site", "--off"), { cmd: "file.show-all", project: "Site", on: false });
  assert.deepEqual(request("file", "open-with", "/w/a.md", "--app", "TextEdit"), { cmd: "file.open-with", path: "/w/a.md", list: false, app: "TextEdit" });
  assert.deepEqual(request("file", "edit", "/w/a.md", "--preview"), { cmd: "file.edit", path: "/w/a.md", on: true, preview: true });
});

// Needs a second disk: FILEMARK_TEST_OTHER_DISK names a scratch folder on it.
const otherDisk = process.env.FILEMARK_TEST_OTHER_DISK;
test("moves and copies across disks, between two project folders", { skip: !otherDisk && "no second disk given" }, async () => {
  const { state, ctx, at } = setUp();
  const far = realpathSync(mkdtempSync(join(otherDisk!, "far-")));
  state.addProject([far], "Far");
  mkdirSync(at("docs/sub"));
  writeFileSync(at("docs/sub/c.md"), "c");
  const cli = <T>(r: EditRequest): Promise<T> =>
    Promise.resolve((editHandlers as unknown as Record<string, (r: EditRequest, c: CommandContext) => T | Promise<T>>)[r.cmd]!(r, ctx));
  await cli({ cmd: "file.copy", paths: [at("a.md")], to: far });
  await cli({ cmd: "file.move", paths: [at("docs")], to: far, updateLinks: false });
  assert.equal(readFileSync(join(far, "a.md"), "utf8"), "# A\n");
  assert.equal(readFileSync(join(far, "docs/sub/c.md"), "utf8"), "c");
  assert.ok(!existsSync(at("docs")));
  await cli({ cmd: "file.undo", project: "Site" });
  assert.equal(readFileSync(at("docs/sub/c.md"), "utf8"), "c");
  await cli({ cmd: "file.delete", paths: [join(far, "a.md")], recursive: false });
  assert.ok(!existsSync(join(far, "a.md")));
});

test("a delete is its own undo step: undo brings it back from the Trash, and the undo field says so", async () => {
  const { cli, at } = setUp();
  type Answer = { changes: { op: string; to?: string }[]; undo: string | null; redo: string | null };
  await cli({ cmd: "file.duplicate", paths: [at("a.md")] });
  const deleted = await cli<Answer>({ cmd: "file.delete", paths: [at("a copy.md")], recursive: false });
  assert.equal(deleted.undo, "Undo Delete");
  const undone = await cli<Answer>({ cmd: "file.undo", project: "Site" });
  assert.deepEqual(undone.changes.map((ch) => [ch.op, ch.to]), [["created", at("a copy.md")]]);
  assert.equal(readFileSync(at("a copy.md"), "utf8"), "# A\n");
  assert.deepEqual([undone.undo, undone.redo], ["Undo Duplicate", "Redo Delete"]);
  const redone = await cli<Answer>({ cmd: "file.redo", project: "Site" });
  assert.ok(!existsSync(at("a copy.md")));
  assert.equal(redone.undo, "Undo Delete");
  await cli({ cmd: "file.undo", project: "Site" });
  await cli({ cmd: "file.undo", project: "Site" });
  assert.ok(!existsSync(at("a copy.md")), "then the duplicate is taken back");
});

test("an undo that can do nothing says so, is not ok, and leaves the steps before it usable", async () => {
  const { cli, at } = setUp();
  type Answer = { changes: { to?: string }[]; undo: string | null };
  await cli({ cmd: "file.new", path: at("first.md") });
  // A delete whose file left the Trash: undo says so and goes on with the step before.
  const gone = await cli<Answer>({ cmd: "file.delete", paths: [at("docs/b.md")], recursive: false });
  rmSync(gone.changes[0]!.to!);
  await assert.rejects(cli({ cmd: "file.undo", project: "Site" }), /not in the Trash any more/);
  // Its name taken again: the answer says where the deleted one is.
  const taken = await cli<Answer>({ cmd: "file.delete", paths: [at("a.md")], recursive: false });
  writeFileSync(at("a.md"), "new\n");
  await assert.rejects(cli({ cmd: "file.undo", project: "Site" }), (e: Error) => e.message.includes("is taken again") && e.message.includes(taken.changes[0]!.to!));
  // A new file deleted by another program: nothing to take back, so not ok.
  await cli({ cmd: "file.new", path: at("second.md") });
  rmSync(at("second.md"));
  await assert.rejects(cli({ cmd: "file.undo", project: "Site" }), /not there any more/);
  const last = await cli<Answer>({ cmd: "file.undo", project: "Site" });
  assert.ok(!existsSync(at("first.md")), "the step before still works");
  assert.equal(last.changes.length, 1);
  await assert.rejects(cli({ cmd: "file.undo", project: "Site" }), /Nothing to undo/);
});

test("undo of a rename with --update-links puts the links back; a file changed since keeps its links and is named", async () => {
  const { cli, at } = setUp();
  type Answer = { links?: { files: { path: string; skipped: string | null; fixes: { line: number; from: string; to: string }[] }[] } };
  writeFileSync(at("docs/one.md"), "See [b](./b.md).\n");
  writeFileSync(at("two.md"), "See [b](docs/b.md).\n");
  await cli({ cmd: "file.rename", path: at("docs/b.md"), name: "c.md", updateLinks: true });
  assert.equal(readFileSync(at("two.md"), "utf8"), "See [b](docs/c.md).\n");
  const undone = await cli<Answer>({ cmd: "file.undo", project: "Site" });
  assert.ok(existsSync(at("docs/b.md")));
  assert.equal(readFileSync(at("docs/one.md"), "utf8"), "See [b](./b.md).\n");
  assert.equal(readFileSync(at("two.md"), "utf8"), "See [b](docs/b.md).\n");
  assert.deepEqual(undone.links!.files.map((f) => [f.path, f.skipped, f.fixes[0]!.to]).sort(), [[at("docs/one.md"), null, "./b.md"], [at("two.md"), null, "docs/b.md"]]);
  // Redo changes them again; then one file is edited, and undo leaves its links and says which.
  await cli({ cmd: "file.redo", project: "Site" });
  assert.equal(readFileSync(at("two.md"), "utf8"), "See [b](docs/c.md).\n");
  writeFileSync(at("two.md"), "See [b](docs/c.md).\nMore.\n");
  const again = await cli<Answer>({ cmd: "file.undo", project: "Site" });
  assert.equal(readFileSync(at("docs/one.md"), "utf8"), "See [b](./b.md).\n");
  assert.equal(readFileSync(at("two.md"), "utf8"), "See [b](docs/c.md).\nMore.\n");
  const stays = again.links!.files.find((f) => f.skipped)!;
  assert.deepEqual([stays.path, stays.fixes], [at("two.md"), [{ line: 1, from: "docs/c.md", to: "docs/b.md" }]]);
  const text = editCommands.find((s) => s.name === "file undo")!.render(again as never);
  assert.match(text, /1 link stays as it is.*\n.*two\.md:1\s+docs\/c\.md/);
});

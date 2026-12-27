import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { appHandlers } from "../src/main/commands/app";
import { coreHandlers } from "../src/main/commands/core";
import { groupsHandlers, type ListedTab, type TabsData } from "../src/main/commands/groups";
import type { CommandContext } from "../src/main/commands/handlers";
import { copyEntry, plainDiskError, writeOver } from "../src/main/edit/disk";
import { UserError } from "../src/main/errors";
import { foldersContaining } from "../src/main/match";
import { SettingsFile } from "../src/main/settingsFile";
import { AppState } from "../src/main/state";
import { fileId, type FileAddress, type Project } from "../src/shared/contract";
import { pageAddress } from "../src/shared/pages";
import type { CoreRequest } from "../src/shared/requests/core";
import type { GroupRequest } from "../src/shared/requests/groups";
import { SETTINGS_FILE_ADDRESS } from "../src/shared/settingsAddress";

const scratch = (name: string): string => realpathSync(mkdtempSync(join(tmpdir(), `filemark-polish-${name}-`)));

/** A project with one folder, its window open or closed as `windows` says. */
function setUp(windows: Record<string, unknown> = { isOpen: () => false, forProject: () => undefined, updateTitle() {} }) {
  const root = scratch("ctx");
  const state = new AppState(join(root, "state"));
  const project = state.addProject([join(root, "site")], "Site");
  const folder = project.folders[0]!;
  mkdirSync(join(folder.path, "docs"), { recursive: true });
  for (const name of ["a.md", "b.md"]) writeFileSync(join(folder.path, "docs", name), `# ${name}\n`);
  const ctx = {
    state,
    windows,
    find: () => project,
    locate(path: string) {
      const m = foldersContaining([project], path).find((x) => x.relPath !== "")!;
      return { project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    pathOf: (_p: Project, file: { relPath: string }) => join(folder.path, file.relPath),
    describe: (p: Project) => ({ name: p.name }),
  } as unknown as CommandContext;
  const address = (rel: string): FileAddress => ({ folderId: folder.id, relPath: rel });
  return { ctx, state, project, folder, address, at: (rel: string) => join(folder.path, rel) };
}

const callGroups = <T>(r: GroupRequest, ctx: CommandContext): Promise<T> =>
  Promise.resolve((groupsHandlers as unknown as Record<string, (r: GroupRequest, c: CommandContext) => T | Promise<T>>)[r.cmd]!(r, ctx));
const callCore = (r: CoreRequest, ctx: CommandContext, handlers: object): Promise<unknown> =>
  Promise.resolve((handlers as Record<string, (r: CoreRequest, c: CommandContext) => unknown>)[r.cmd]!(r, ctx));

// P1: a refused save or copy named our hidden copy (".ro.md.filemark-1a2b3c4d")
// or the whole cp command line instead of the person's file.
test("a save or copy the disk refuses says why in plain words, with the file's own name", async (t) => {
  if (process.getuid?.() === 0) return t.skip("root may write anywhere");
  const root = scratch("disk");
  const locked = join(root, "locked");
  mkdirSync(locked);
  const file = join(locked, "ro.md");
  writeFileSync(file, "# Read only\n");
  const bytes = readFileSync(file);
  const version = { hash: createHash("sha256").update(bytes).digest("hex"), size: bytes.length, mtimeMs: statSync(file).mtimeMs };
  chmodSync(locked, 0o555);
  t.after(() => chmodSync(locked, 0o755));
  const plain = (err: unknown): boolean => {
    assert.ok(err instanceof UserError, String(err));
    assert.equal(err.code, "disk");
    assert.doesNotMatch(err.message, /filemark-[0-9a-f]|\/bin\/cp|EACCES|EPERM/, err.message);
    return true;
  };
  await assert.rejects(writeOver(file, version, "# Changed\n", join(root, "keep")), (err) => plain(err) && /ro\.md/.test((err as Error).message));
  assert.equal(readFileSync(file, "utf8"), "# Read only\n", "the file is as it was");
  await assert.rejects(copyEntry(file, join(locked, "ro copy.md")), (err) => plain(err) && /ro copy\.md/.test((err as Error).message));
  // cp says its reason only as text, after the command line.
  const cp = Object.assign(new Error("Command failed: /bin/cp -p -n a /x/.a.filemark-1a2b3c4d"), { code: 1, stderr: "cp: /x/.a.filemark-1a2b3c4d: Permission denied\n" });
  assert.ok(plain(plainDiskError(cp, "/x/a.md")));
  const full = Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  assert.match((plainDiskError(full, "/x/notes.md") as Error).message, /disk is full.*notes\.md/);
  // Anything else stays as it was.
  const other = new Error("something else");
  assert.equal(plainDiskError(other, "/x/a.md"), other);
});

// P2: app quit and project close answered ok while Cancel kept the window open.
test("app quit and project close fail with canceled when Cancel keeps a window open", async () => {
  const { ctx, project } = setUp();
  const kept = { projectId: project.id };
  const windows = ctx.windows as unknown as Record<string, unknown>;
  windows.mayQuit = () => Promise.resolve(kept);
  await assert.rejects(callCore({ cmd: "app.quit" }, ctx, appHandlers), (err) => err instanceof UserError && err.code === "canceled" && /stayed open/.test(err.message) && err.message.includes("Site"));
  windows.closeProject = () => Promise.resolve("kept");
  await assert.rejects(callCore({ cmd: "project.close", project: "Site" }, ctx, coreHandlers), (err) => err instanceof UserError && err.code === "canceled");
  windows.closeProject = () => Promise.resolve("closed");
  assert.deepEqual(await callCore({ cmd: "project.close", project: "Site" }, ctx, coreHandlers), { name: "Site", wasOpen: true });
  windows.closeProject = () => Promise.resolve("not-open");
  assert.deepEqual(await callCore({ cmd: "project.close", project: "Site" }, ctx, coreHandlers), { name: "Site", wasOpen: false });
});

// P3: tab close dropped a tab with unsaved text and said "unsaved": false.
test("tab close names the closed files whose unsaved text is kept", async () => {
  const { ctx, state, project, address, at } = setUp();
  const s = state.session(project.id).value;
  s.tabs = [address("docs/a.md"), address("docs/b.md")];
  s.active = s.tabs[0]!;
  const a = { ...address("docs/a.md"), path: at("docs/a.md"), kind: "file" };
  mkdirSync(join(state.home, "unsaved"), { recursive: true });
  writeFileSync(join(state.home, "unsaved", `${project.id}.json`), JSON.stringify({ [fileId(a)]: { file: a, text: "# typed\n", version: null, savedAt: 1 } }));
  const one = await callGroups<TabsData & { path: string; unsavedKept: string[] }>({ cmd: "tab.close", path: at("docs/a.md"), project: "Site" }, ctx);
  assert.deepEqual(one.unsavedKept, [at("docs/a.md")]);
  assert.deepEqual(one.tabs.map((t) => t.path), [at("docs/b.md")]);
  const rest = await callGroups<TabsData & { unsavedKept: string[] }>({ cmd: "tab.close.all", project: "Site" }, ctx);
  assert.deepEqual(rest.unsavedKept, [], "b.md has no unsaved text");
  assert.equal(JSON.parse(readFileSync(join(state.home, "unsaved", `${project.id}.json`), "utf8"))[fileId(a)].text, "# typed\n", "the text stays kept");
});

// P4: a window holding settings.jsonc heard nothing when only its comments changed.
test("settings.jsonc tells of every change of its text, comments too", async () => {
  const home = scratch("settings");
  const told: number[] = [];
  const file = new SettingsFile(home, () => told.push(1));
  try {
    const before = told.length;
    writeFileSync(file.path, `${readFileSync(file.path, "utf8")}\n// a note by Alice\n`);
    file.reload();
    assert.equal(told.length, before + 1);
    file.reload();
    assert.equal(told.length, before + 1, "the same text again tells nothing");
  } finally {
    file.close();
  }
});

// P6: tab list left out Help, Settings, Keyboard shortcuts and settings.jsonc.
test("tab list lists page tabs and settings.jsonc, marked as pages", async () => {
  const { ctx, state, project, address, at } = setUp();
  const s = state.session(project.id).value;
  s.tabs = [address("docs/a.md"), pageAddress("help"), pageAddress("settings"), pageAddress("shortcuts"), SETTINGS_FILE_ADDRESS];
  s.active = pageAddress("help");
  const tabs = await callGroups<ListedTab[]>({ cmd: "tab.list", project: "Site" }, ctx);
  assert.deepEqual(
    tabs.map((t) => [t.page, t.path, t.active]),
    [
      [null, at("docs/a.md"), false],
      ["Help", null, true],
      ["Settings", null, false],
      ["Keyboard shortcuts", null, false],
      ["settings.jsonc", join(state.home, "settings.jsonc"), false],
    ],
  );
});

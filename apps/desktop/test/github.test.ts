import "./headlessHome";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { answerRequest } from "../src/main/cliServer";
import { Commands } from "../src/main/commands";
import { unsavedSet } from "../src/main/edit/actions";
import { UserError } from "../src/main/errors";
import { githubCall, pictureOfCopy } from "../src/main/github/calls";
import { usualTools } from "../src/main/github/tools";
import { settingNamed } from "../src/main/settings";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import type { CliRequest, FileAddress, Project, WindowEvent } from "../src/shared/contract";
import { copyRootId } from "../src/shared/copyRoot";
import type { GithubFolderInfo, GithubJobInfo, GithubUpdate } from "../src/shared/requests/github";
import type { ProjectDescription } from "../src/main/commands/handlers";
import { look } from "../src/main/review/changes";
import type { ChangedFile, CheckAnswer, NeedRow } from "../src/shared/requests/review";
import { FakeGithub, tokenOf } from "./githubServer";

const hub = new FakeGithub();
before(() => hub.listen());
after(() => hub.stop());

let count = 0;

/** Filemark with its own data folder, and windows that only take notes. */
function app(o: { now?: () => number; offTools?: boolean } = {}) {
  const home = join(hub.root, `home-${count++}`);
  const state = new AppState(home);
  const events: WindowEvent[] = [];
  const open = new Set<string>();
  const win = (project: Project) => ({
    send(event: WindowEvent) {
      events.push(event);
      if (event.type !== "open-file") return;
      const s = state.session(project.id).value;
      s.tabs = [...s.tabs, event.file];
      s.active = event.file;
    },
  });
  const windows = {
    isOpen: (id: string) => open.has(id),
    focused: () => undefined,
    openProject: (p: Project) => (open.add(p.id), win(p)),
    forProject: (id: string) => (open.has(id) ? { ...win(state.project(id)!), watchers: new Map(), snapshots: async () => [] } : undefined),
    retireProject: (id: string) => open.delete(id),
    projectChanged: async () => {},
    updateTitle() {},
    broadcast() {},
  } as unknown as WindowManager;
  const commands = new Commands(state, windows, { ...hub.options, now: o.now, ...(o.offTools && { tools: { dirs: [join(hub.root, "nothing")] } }) });
  const run = <T>(request: CliRequest, signal?: AbortSignal): Promise<T> => commands.run(request, signal) as Promise<T>;
  const add = (project: string, link: string, account?: string) => run<ProjectDescription>({ cmd: "folder.get", project, link, account });
  const project = state.addProject([], "Reading");
  return { home, state, commands, events, open, run, add, project, copies: join(home, "github") };
}

const fails = async (work: Promise<unknown>, code: string, text: RegExp): Promise<string> => {
  const err = await work.then(() => assert.fail("it did not fail"), (e: unknown) => e as UserError);
  assert.ok(err instanceof UserError, String(err));
  assert.equal(err.code, code, err.message);
  assert.match(err.message, text);
  return err.message;
};
const until = async (ok: () => boolean, what: string): Promise<void> => {
  const end = Date.now() + 15_000;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 20));
  }
};
/** Files on disk below a folder, without git's own. */
const filesIn = (dir: string, prefix = ""): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === ".git" ? [] : e.isDirectory() ? filesIn(join(dir, e.name), `${prefix}${e.name}/`) : [prefix + e.name])).sort();
const leftOver = (a: ReturnType<typeof app>): string[] => (existsSync(join(a.copies, ".partial")) ? readdirSync(join(a.copies, ".partial")) : []);
const copyRoot = (a: ReturnType<typeof app>, i = 0): string => a.commands.github.rootOf(a.project.folders[i]!)!;

test("a repository: all its files, on its default branch, with no login", async () => {
  hub.repo("acme/guides", { "README.md": "# Guides\n", "docs/a.md": "# A\n", "src/x.ts": "x\n" });
  const a = app();
  const project = await a.add("Reading", "https://github.com/acme/guides");
  const folder = project.folders[0]!;
  assert.equal(folder.label, "guides");
  assert.deepEqual(filesIn(folder.path), ["README.md", "docs/a.md", "src/x.ts"]);
  assert.deepEqual([folder.github!.repo, folder.github!.ref, folder.github!.problem], ["acme/guides", "main", null]);
  const [info] = await a.run<GithubFolderInfo[]>({ cmd: "github.list", project: "Reading" });
  assert.equal(info!.account, "no login");
  assert.equal(info!.url, "https://github.com/acme/guides/tree/main");
  assert.match(info!.commit!, /^[0-9a-f]{7}$/);
  assert.deepEqual(leftOver(a), []);
  // The same link, written differently, is the same folder.
  assert.equal((await a.add("Reading", "acme/Guides")).folders.length, 1);
});

test("a folder link gets only that folder, and the pictures its documents use", async () => {
  hub.repo("acme/site", {
    "README.md": "# Site\n",
    "docs/a.md": '![one](../img/one.png)\n<img src="/img/deep/two.svg">\n![no](../img/missing.png)\n![out](../../../etc/passwd.png)\n[ref]: ../img/ref%20three.gif\n',
    "docs/in/b.md": "# B\n",
    "docs-old/c.md": "# C\n",
    "img/one.png": "one",
    "img/deep/two.svg": "two",
    "img/ref three.gif": "three",
    "img/unused.png": "unused",
    "big/huge.txt": "BIGCONTENT",
  });
  const a = app();
  const folder = (await a.add("Reading", "https://github.com/acme/site/tree/main/docs")).folders[0]!;
  assert.equal(folder.label, "site/docs");
  assert.deepEqual(filesIn(folder.path), ["a.md", "in/b.md"]);
  assert.deepEqual(filesIn(copyRoot(a)), ["docs/a.md", "docs/in/b.md", "img/deep/two.svg", "img/one.png", "img/ref three.gif"]);
  // Pictures come through the window's address for the copy's top; nothing else does.
  const at = (relPath: string): FileAddress => ({ folderId: copyRootId(a.project.folders[0]!.id), relPath });
  assert.equal(readFileSync(pictureOfCopy(a.commands, a.project, at("img/one.png"))!, "utf8"), "one");
  for (const bad of ["docs/a.md", ".git/config", ".git/x.png", "../x.png", "/etc/x.png"]) assert.throws(() => pictureOfCopy(a.commands, a.project, at(bad)), UserError, bad);
  assert.equal(pictureOfCopy(a.commands, a.project, { folderId: a.project.folders[0]!.id, relPath: "a.md" }), null);
});

test("a file link shows that file, at its line; a folder link to a file works too", async () => {
  hub.repo("acme/one", { "docs/a.md": "# A\n\n![p](p.png)\n", "docs/b.md": "# B\n", "docs/p.png": "p" });
  const a = app();
  const folder = (await a.add("Reading", "https://github.com/acme/one/blob/main/docs/a.md#L3")).folders[0]!;
  assert.deepEqual(folder.only, ["a.md"]);
  assert.deepEqual(filesIn(folder.path), ["a.md", "p.png"]);
  assert.deepEqual((await a.commands.files(a.project)).map((f) => f.entry.relPath), ["a.md"]);
  await a.add("Reading", "https://github.com/acme/one/tree/main/docs/b.md");
  assert.deepEqual(a.project.folders.map((f) => f.only), [["a.md"], ["b.md"]]);
});

test("branches with / in them, tags and commits", async () => {
  hub.repo("acme/slash", { "docs/a.md": "main\n" });
  const first = hub.commit("acme/slash", { "docs/a.md": "feature\n" }, "feature/new/docs");
  hub.commit("acme/slash", { "docs/a.md": "tagged\n" }, "release");
  hub.tag("acme/slash", "v1.0");
  hub.commit("acme/slash", { "docs/a.md": "later\n" }, "release");
  const a = app();
  const text = async (link: string): Promise<string> => {
    const folders = (await a.add("Reading", link)).folders;
    return readFileSync(join(folders.at(-1)!.path, "a.md"), "utf8");
  };
  assert.equal(await text("https://github.com/acme/slash/tree/feature/new/docs/docs"), "feature\n");
  assert.equal(await text("https://github.com/acme/slash/tree/v1.0/docs"), "tagged\n");
  assert.equal(await text(`https://github.com/acme/slash/tree/${first}/docs`), "feature\n");
  assert.equal(await text("https://github.com/acme/slash/tree/HEAD/docs"), "main\n");
  assert.deepEqual(a.project.folders.map((f) => f.source.kind === "github" && f.source.refKind), ["branch", "tag", "commit", "branch"]);
  const states = await a.run<GithubUpdate[]>({ cmd: "github.update", project: "Reading" });
  assert.deepEqual(states.map((s) => s.state), ["current", "current", "fixed", "current"]);
  await fails(a.add("Reading", "https://github.com/acme/slash/tree/nope/docs"), "not_found", /no branch or tag called nope/);
  await fails(a.add("Reading", `https://github.com/acme/slash/tree/${first.slice(0, 8)}/docs`), "not_found", /all 40 characters/);
  await fails(a.add("Reading", "https://github.com/acme/slash/tree/main/none"), "not_found", /has no folder none/);
  assert.equal(a.project.folders.length, 4);
  assert.deepEqual(leftOver(a), []);
});

test("several accounts: the one that can see it is found, remembered by name, and used first next time", async () => {
  hub.repo("closed/plans", { "README.md": "# Plans\n", "docs/a.md": "# A\n" }, { for: ["work"] });
  hub.signIn([{ name: "home" }, { name: "old", bad: true }, { name: "work" }]);
  const a = app();
  await a.add("Reading", "https://github.com/closed/plans/tree/main/docs");
  assert.equal(a.commands.github.folders(a.project)[0]!.account, "work");
  assert.deepEqual({ ...a.state.github.value.owners }, { closed: "work" });
  assert.doesNotMatch(hub.args, /token --hostname github\.com --user old/, "a login that does not work is not tried");
  assert.doesNotMatch(hub.args, /auth (switch|login|setup-git|refresh)/);
  hub.requests = [];
  await a.run({ cmd: "github.update" });
  // Git asks without a login, then with it, then for the branches: one way tried, not four.
  assert.equal(hub.requests.length, 3, "answered at the first try");

  // The token is nowhere: not in the copy, the state, the settings, the arguments, a trace or an event.
  const token = tokenOf("work");
  assert.deepEqual(hub.leaks(token, a.home), []);
  assert.ok(!existsSync(join(hub.root, "trace.log")));
  assert.ok(!JSON.stringify(a.events).includes(token));
  assert.match(readFileSync(join(copyRoot(a), ".git", "config"), "utf8"), /url = http:\/\/127\.0\.0\.1:\d+\/closed\/plans\.git/);
});

test("no access: says what was tried, keeps nothing, and leaks nothing", async () => {
  hub.repo("closed/other", { "a.md": "a" }, { for: ["somebody"] });
  hub.signIn([{ name: "home" }, { name: "work" }]);
  const a = app();
  const message = await fails(a.add("Reading", "https://github.com/closed/other"), "no_access", /Tried: no login, home, work, SSH/);
  assert.match(message, /gh auth login/);
  for (const name of ["home", "work"]) {
    assert.ok(!message.includes(tokenOf(name)));
    assert.deepEqual(hub.leaks(tokenOf(name), a.home), []);
  }
  await fails(a.add("Reading", "https://github.com/closed/not-there"), "no_access", /No access to closed\/not-there, or there is no such repository/);
  assert.deepEqual([a.project.folders.length, leftOver(a)], [0, []]);
  assert.deepEqual(readdirSync(a.copies), [".partial"]);
  // A new project is only made once its files are here.
  await fails(a.run({ cmd: "project.add", paths: [], links: ["closed/other"], open: false, background: true }), "no_access", /closed\/other/);
  assert.equal(a.state.projects.length, 1);
});

test("an account set for an owner is the only one tried; forget lets every one try again", async () => {
  hub.repo("team/notes", { "a.md": "a" }, { for: ["work"] });
  hub.signIn([{ name: "home" }, { name: "work" }]);
  const a = app();
  await a.run({ cmd: "github.use", owner: "Team", account: "home" });
  assert.match(readFileSync(a.state.settings.path, "utf8"), /"github\.accounts": \{\s*"team": "home"\s*\}/);
  await fails(a.add("Reading", "team/notes"), "no_access", /Tried: home, no login\.\n.*Only the account home/s);
  // Named for one command, it wins over the setting.
  await a.add("Reading", "team/notes", "work");
  const forgot = await a.run<{ forgot: boolean; chosen: object; remembered: object }>({ cmd: "github.forget", owner: "team" });
  assert.deepEqual([forgot.forgot, forgot.chosen, forgot.remembered], [true, {}, {}]);
  assert.doesNotMatch(readFileSync(a.state.settings.path, "utf8"), /github\.accounts/);
  await fails(a.run({ cmd: "github.use", owner: "a b", account: "home" }), "invalid", /not an owner/);
  await fails(a.run({ cmd: "github.use", owner: "team", account: "--token" }), "invalid", /not the name/);
});

test("the user's own git login works where gh has no account, and is not changed", async () => {
  hub.repo("closed/git", { "a.md": "a" }, { for: ["gitlogin"] });
  hub.signIn([{ name: "home" }]);
  hub.gitLogin("gitlogin");
  const a = app();
  await a.add("Reading", "closed/git");
  assert.equal(a.commands.github.folders(a.project)[0]!.account, "your git login");
  assert.match(hub.args, /helper get/);
  assert.doesNotMatch(hub.args, /helper (store|erase)/);
  assert.deepEqual(hub.leaks(tokenOf("gitlogin"), a.home), []);
  rmSync(join(hub.home, ".gitconfig"));
});

test("SSH links, with an alias of the SSH settings", async () => {
  hub.repo("closed/ssh", { "a.md": "a" }, { for: ["nobody"] });
  hub.signIn([]);
  hub.allowSsh();
  const a = app();
  await a.add("Reading", "git@work-alias:closed/ssh.git");
  const [info] = a.commands.github.folders(a.project);
  assert.deepEqual([info!.account, info!.repo], ["SSH", "closed/ssh"]);
  assert.match(hub.args, /ssh -oBatchMode=yes .*git@work-alias git-upload-pack 'closed\/ssh\.git'/);
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.state, "current");
  await fails(a.add("Reading", "git@other-alias:closed/ssh.git"), "invalid", /leads to files\.example\.org, which is not GitHub/);
  rmSync(join(hub.root, "ssh-works"));
});

test("no gh and no git: says what is missing", async () => {
  hub.repo("closed/nogh", { "a.md": "a" }, { for: ["work"] });
  hub.removeGh();
  const a = app();
  await fails(a.add("Reading", "closed/nogh"), "no_access", /gh command is not on this Mac.*brew install gh/s);
  hub.signIn([]);
  await fails(app({ offTools: true }).add("Reading", "acme/guides"), "not_supported", /need git.*xcode-select --install/s);
  // From the Dock there is no PATH worth the name; the usual places are still looked in.
  assert.ok(usualTools({}).dirs.includes("/opt/homebrew/bin") && usualTools({}).dirs.includes("/usr/bin"));
  assert.ok(!usualTools({ PATH: ".:relative" }).dirs.includes("relative"));
});

test("an update brings new, changed and deleted files, and new pictures", async () => {
  hub.repo("acme/moving", { "docs/a.md": "one ![x](../img/x.png)\n", "docs/gone.md": "gone\n", "img/x.png": "x1", "img/y.png": "y1" });
  const a = app();
  await a.add("Reading", "https://github.com/acme/moving/tree/main/docs");
  hub.commit("acme/moving", { "docs/a.md": "two ![x](../img/x.png) ![y](../img/y.png)\n", "docs/gone.md": null, "docs/new.md": "new\n", "img/x.png": "x2" });
  const [done] = await a.run<GithubUpdate[]>({ cmd: "github.update", project: "Reading", folder: "moving/docs" });
  assert.equal(done!.state, "updated", done!.message);
  const root = copyRoot(a);
  assert.deepEqual(filesIn(root), ["docs/a.md", "docs/new.md", "img/x.png", "img/y.png"]);
  assert.equal(readFileSync(join(root, "img/x.png"), "utf8"), "x2");
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.state, "current");
});

test("a copy edited here says how many files differ from GitHub, in github list and in an update with nothing new", async () => {
  hub.repo("acme/edited", { "a.md": "a1\n", "b.md": "b1\n" });
  const a = app();
  await a.add("Reading", "acme/edited");
  const list = async () => (await a.run<GithubFolderInfo[]>({ cmd: "github.list" }))[0]!;
  assert.equal((await list()).changed, 0);
  writeFileSync(join(copyRoot(a), "a.md"), "a1\nmine\n");
  assert.equal((await list()).changed, 1);
  const [done] = await a.run<GithubUpdate[]>({ cmd: "github.update" });
  assert.deepEqual([done!.state, done!.changed], ["current", 1]);
  assert.match(done!.message, /up to date with GitHub; 1 file here differs from it, changed here\./);
});

test("an update never touches a copy with changes of yours", async () => {
  hub.repo("acme/mine", { "a.md": "a1\n", "b.md": "b1\n", ".gitignore": "*.log\n" });
  const changes: [string, (root: string, a: ReturnType<typeof app>) => void][] = [
    ["edited", (root) => writeFileSync(join(root, "a.md"), "mine\n")],
    ["new", (root) => writeFileSync(join(root, "c.md"), "mine\n")],
    ["ignored", (root) => writeFileSync(join(root, "x.log"), "mine\n")],
    ["deleted", (root) => rmSync(join(root, "b.md"))],
    ["unsaved", (_root, a) => unsavedSet(a.commands, a.project, { folderId: a.project.folders[0]!.id, relPath: "a.md" }, "typed", null)],
  ];
  const apps = await Promise.all(changes.map(async ([what, change]) => {
    const a = app();
    await a.add("Reading", "acme/mine");
    change(copyRoot(a), a);
    return { what, a, before: filesIn(copyRoot(a)) };
  }));
  hub.commit("acme/mine", { "a.md": "a2\n", "b.md": "b2\n", "c.md": "theirs\n", "x.log": "theirs\n" });
  for (const { what, a, before } of apps) {
    const root = copyRoot(a);
    const [done] = await a.run<GithubUpdate[]>({ cmd: "github.update" });
    assert.equal(done!.state, "edited", what);
    assert.match(done!.message, /One file was changed \(.*Your changes are kept/, what);
    assert.deepEqual(filesIn(root), before, what);
    assert.notEqual(readFileSync(join(root, "a.md"), "utf8"), "a2\n", what);
    // Taken out of the project, the copy stays and it says where.
    const { kept } = await a.run<{ kept: string }>({ cmd: "folder.remove", project: "Reading", path: root });
    assert.ok(kept.includes(root), what);
    assert.deepEqual([a.project.folders.length, filesIn(root)], [0, before], what);
  }
  // Undone, updates come again.
  const a = app();
  await a.add("Reading", "acme/mine");
  const file = join(copyRoot(a), "a.md");
  writeFileSync(file, "mine\n");
  hub.commit("acme/mine", { "a.md": "a3\n" });
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.edits, 1);
  writeFileSync(file, "a2\n");
  const [done] = await a.run<GithubUpdate[]>({ cmd: "github.update" });
  assert.deepEqual([done!.state, done!.edits, readFileSync(file, "utf8")], ["updated", 0, "a3\n"]);
});

test("removing: the copy goes with its last project, and only then", async () => {
  hub.repo("acme/shared", { "a.md": "a" });
  const a = app();
  await a.add("Reading", "acme/shared");
  a.state.addProject([], "Second");
  await a.add("Second", "acme/shared");
  const root = copyRoot(a);
  assert.equal(a.state.projects[1]!.folders[0]!.path, root, "one copy for both");
  const again = await a.run<{ created: boolean; name: string }>({ cmd: "project.add", paths: [], links: ["acme/shared"], open: false, background: true });
  assert.deepEqual([again.created, again.name], [false, "Reading"]);
  assert.equal((await a.run<{ kept: null }>({ cmd: "folder.remove", project: "Reading", path: root })).kept, null);
  assert.ok(existsSync(join(root, "a.md")));
  writeFileSync(join(root, ".DS_Store"), "finder");
  assert.equal((await a.run<{ kept: null }>({ cmd: "project.remove", project: "Second" })).kept, null);
  assert.ok(!existsSync(join(a.copies, "github.com")), "no empty folders stay");
  assert.deepEqual([leftOver(a), Object.keys(a.state.github.value.copies)], [[], []]);
});

test("offline, a branch or a repository that is gone: the files stay and it says why", async () => {
  hub.repo("acme/fragile", { "a.md": "a" });
  hub.commit("acme/fragile", { "a.md": "topic" }, "topic");
  const a = app();
  await a.add("Reading", "https://github.com/acme/fragile/tree/topic");
  const update = async (): Promise<GithubUpdate> => (await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!;
  await hub.stop();
  const offline = await update();
  assert.deepEqual([offline.state, readFileSync(join(copyRoot(a), "a.md"), "utf8")], ["failed", "topic"]);
  assert.match(offline.message, /could not be reached/);
  await fails(a.add("Reading", "acme/guides"), "offline", /could not be reached/);
  await hub.listen();
  assert.equal((await update()).problem, null);
  hub.dropBranch("acme/fragile", "topic");
  assert.match((await update()).message, /no branch topic any more\. The files stay/);
  hub.private_.set("acme/fragile", ["nobody"]);
  assert.match((await update()).message, /No access to acme\/fragile/);
  assert.equal(readFileSync(join(copyRoot(a), "a.md"), "utf8"), "topic");
  // Deleted by hand while it can't be got: said, not hidden. With access it comes back.
  hub.private_.delete("acme/fragile");
  hub.commit("acme/fragile", { "a.md": "back" }, "topic");
  rmSync(copyRoot(a), { recursive: true });
  assert.equal((await update()).state, "updated");
  assert.equal(readFileSync(join(copyRoot(a), "a.md"), "utf8"), "back");
});

test("cancel, from the command line and a window, leaves nothing behind", async () => {
  hub.repo("acme/slow", { "a.md": "a" });
  let asked = 0;
  hub.onRequest = async (path) => {
    if (path.endsWith("git-upload-pack") && ++asked === 2) await new Promise((r) => setTimeout(r, 60_000).unref());
    return true;
  };
  const a = app();
  const stop = new AbortController();
  const answer = answerRequest({ cmd: "folder.get", project: "Reading", link: "acme/slow" }, a.commands, stop.signal);
  await until(() => asked === 2, "the fetch began");
  stop.abort();
  assert.equal(((await answer) as { error: { code: string } }).error.code, "canceled");
  assert.deepEqual([leftOver(a), a.project.folders.length], [[], 0]);

  asked = 0;
  a.open.add(a.project.id);
  await githubCall(a.commands, a.project, { cmd: "add", link: "acme/slow" });
  await until(() => asked === 2, "the second fetch began");
  const [job] = a.commands.github.state(a.project).jobs;
  assert.equal(job!.title, "acme/slow");
  await githubCall(a.commands, a.project, { cmd: "cancel", job: job!.id });
  await until(() => a.commands.github.state(a.project).jobs.length === 0, "the job is gone");
  assert.deepEqual([leftOver(a), a.project.folders.length], [[], 0]);
  hub.onRequest = () => true;
});

test("a window's job: the folder and its readme show, a failure can be tried again", async () => {
  hub.repo("acme/window", { "README.md": "# Hi\n", "docs/a.md": "# A\n\n## Part two\n\ntext\n" });
  const a = app();
  a.open.add(a.project.id);
  const call = (c: Parameters<typeof githubCall>[2]) => githubCall(a.commands, a.project, c);
  hub.onRequest = () => false;
  await call({ cmd: "add", link: "https://github.com/acme/window" });
  await until(() => a.commands.github.state(a.project).jobs[0]?.error != null, "it failed");
  assert.match(a.commands.github.state(a.project).jobs[0]!.error!, /could not be reached/);
  hub.onRequest = () => true;
  await call({ cmd: "retry", job: a.commands.github.state(a.project).jobs[0]!.id });
  await until(() => a.events.some((e) => e.type === "open-file"), "the readme opened");
  const opened = () => a.events.flatMap((e) => (e.type === "open-file" ? [[e.file.relPath, e.target.line]] : []));
  assert.deepEqual(opened(), [["README.md", undefined]]);
  await call({ cmd: "add", link: "https://github.com/acme/window/blob/main/docs/a.md#part-two" });
  await until(() => opened().length === 2, "the file opened");
  assert.deepEqual(opened()[1], ["a.md", 3]);
  await until(() => a.events.some((e) => e.type === "github" && e.state.jobs.length === 0 && e.state.folders.length === 2), "the window is told");
  await fails(call({ cmd: "add", link: "https://github.com/acme/window/issues" }), "invalid", /no files to read/);
  assert.equal(((await githubCall(a.commands, null, { cmd: "read", link: "acme/window" })) as { ok: boolean }).ok, true);
  await fails(githubCall(a.commands, null, { cmd: "add", link: "acme/window" }), "invalid", /no project/);
});

test("a project that opens is updated at most every ten minutes, and not when that is off", async () => {
  hub.repo("acme/auto", { "a.md": "1" });
  let now = 1_000_000_000;
  const a = app({ now: () => now });
  await a.add("Reading", "acme/auto");
  hub.commit("acme/auto", { "a.md": "2" });
  const text = (): string => readFileSync(join(copyRoot(a), "a.md"), "utf8");
  hub.requests = [];
  a.commands.github.opened(a.project);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(hub.requests.length, 0, "it was got a moment ago");
  now += 11 * 60_000;
  await a.state.settings.write(new Map([[settingNamed("github.auto-update"), false]]));
  a.commands.github.opened(a.project);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(hub.requests.length, 0, "switched off");
  await a.state.settings.write(new Map([[settingNamed("github.auto-update"), true]]));
  a.commands.github.opened(a.project);
  await until(() => text() === "2", "updated");
});

test("nothing in a repository runs or leads out of it", async () => {
  const mark = join(hub.root, "pwned");
  hub.repo("evil/repo", {
    "docs/a.md": "# A\n![k](link.png)\n",
    "docs/link.png": "-> /etc/passwd",
    "docs/up": "-> ../../../..",
    ".gitattributes": "* filter=evil diff=evil\n*.bin filter=lfs\n*.md text eol=crlf ident\n",
    "docs/big.bin": "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 1\n",
    ".gitmodules": `[submodule "s"]\n\tpath = docs/sub\n\turl = ext::sh -c 'touch ${mark}'\n`,
  });
  hub.rawCommit("evil/repo", [{ mode: "160000", path: "docs/sub", sha: "1".repeat(40) }]);
  // Filters the user has set up themselves are not used on strangers' files either.
  writeFileSync(join(hub.home, ".gitconfig"), `[filter "evil"]\n\tsmudge = touch ${mark}\n[filter "lfs"]\n\tsmudge = touch ${mark}\n[core]\n\tfsmonitor = touch ${mark}\n\thooksPath = ${join(hub.root, "hooks")}\n`);
  mkdirSync(join(hub.root, "hooks"));
  for (const hook of ["post-checkout", "reference-transaction"]) writeFileSync(join(hub.root, "hooks", hook), `#!/bin/sh\ntouch ${mark}\n`, { mode: 0o755 });
  const a = app();
  for (const link of ["https://github.com/evil/repo", "https://github.com/evil/repo/tree/main/docs"]) await a.add("Reading", link);
  await a.run({ cmd: "github.update" });
  assert.ok(!existsSync(mark));
  const root = copyRoot(a);
  for (const rel of ["docs/link.png", "docs/up"]) assert.ok(lstatSync(join(root, rel)).isFile(), `${rel} is a plain file`);
  assert.equal(readFileSync(join(root, "docs/a.md"), "utf8"), "# A\n![k](link.png)\n");
  assert.deepEqual(readdirSync(join(root, ".git")).filter((n) => n === "hooks" || n === "modules"), []);
  await fails(a.add("Reading", "https://github.com/evil/repo/tree/main/docs/up"), "not_supported", /symbolic link/);
  await fails(a.add("Reading", "https://github.com/evil/repo/tree/main/docs/sub"), "not_supported", /submodule/);
  rmSync(join(hub.home, ".gitconfig"));
});

test("two names that only differ in capitals are not taken for changes of yours", async () => {
  hub.repo("acme/case", { "x.md": "x" });
  hub.rawCommit("acme/case", [{ mode: "100644", path: "Read.md", text: "upper" }, { mode: "100644", path: "read.md", text: "lower" }]);
  const a = app();
  await a.add("Reading", "acme/case");
  hub.rawCommit("acme/case", [{ mode: "100644", path: "Read.md", text: "upper 2" }]);
  const [done] = await a.run<GithubUpdate[]>({ cmd: "github.update" });
  assert.equal(done!.state, "updated", done!.message);
  assert.equal((await a.run<{ kept: null }>({ cmd: "folder.remove", project: "Reading", path: copyRoot(a) })).kept, null);
});

test("an empty repository, and a crash half way", async () => {
  hub.repo("acme/empty", {});
  const a = app();
  await fails(a.add("Reading", "acme/empty"), "not_found", /is empty/);
  mkdirSync(join(a.copies, ".partial", "half"), { recursive: true });
  a.commands.github.clean();
  assert.deepEqual(leftOver(a), []);
});

/** What the user is told about files changed outside Filemark. */
const noticed = async (a: ReturnType<typeof app>): Promise<{ changes: string[]; needs: string[] }> => ({
  changes: (await a.run<{ files: ChangedFile[] }>({ cmd: "changes.list", project: "Reading", rejected: false })).files.map((f) => f.path.slice(copyRoot(a).length + 1)).sort(),
  needs: (await a.run<NeedRow[]>({ cmd: "needs.list" })).map((n) => n.kind),
});

test("an update from GitHub is no change made by a program, and hides none that was", async () => {
  hub.repo("acme/notes", { "docs/a.md": "# A\n\none ![x](../img/x.png)\n", "docs/b.md": "# B\n", "docs/gone.md": "gone\n", "img/x.png": "x1" });
  const a = app();
  await a.add("Reading", "https://github.com/acme/notes/tree/main/docs");
  await look(a.commands, a.project);
  hub.commit("acme/notes", { "docs/a.md": "# A\n\ntwo ![x](../img/x.png)\n", "docs/gone.md": null, "docs/new.md": "# New\n", "img/x.png": "x2" });
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.state, "updated");
  assert.deepEqual(await noticed(a), { changes: [], needs: [] });
  // An edit by a program afterwards is one, against the text the update brought.
  const file = join(copyRoot(a), "docs/new.md");
  writeFileSync(file, "# New\n\nby a program\n");
  assert.deepEqual((await noticed(a)).changes, ["docs/new.md"]);
  // The copy is not updated over it, and says which file.
  hub.commit("acme/notes", { "docs/b.md": "# B2\n" });
  const held = (await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!;
  assert.deepEqual([held.state, held.edits], ["edited", 1]);
  assert.match(held.message, /new\.md/);
  assert.deepEqual((await noticed(a)).changes, ["docs/new.md"], "a refused update changes nothing in the list");
  // Rejected, the file is as GitHub has it, and updates go on.
  await a.run({ cmd: "changes.decide", action: "reject", project: "Reading", path: file, pieces: [] });
  assert.equal(readFileSync(file, "utf8"), "# New\n");
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.state, "updated");
  assert.equal(readFileSync(join(copyRoot(a), "docs/b.md"), "utf8"), "# B2\n");
  assert.deepEqual(await noticed(a), { changes: [], needs: [] });
});

test("rejecting a piece after an accepted edit is an edit of yours: the update waits for it", async () => {
  hub.repo("acme/kept", { "a.md": "# A\n\none\n" });
  const a = app();
  await a.add("Reading", "acme/kept");
  await look(a.commands, a.project);
  const file = join(copyRoot(a), "a.md");
  writeFileSync(file, "# A\n\naccepted\n");
  await a.run({ cmd: "changes.decide", action: "accept", project: "Reading", path: file, pieces: [] });
  writeFileSync(file, "# A\n\nanother\n");
  await a.run({ cmd: "changes.decide", action: "reject", project: "Reading", path: file, pieces: [] });
  assert.equal(readFileSync(file, "utf8"), "# A\n\naccepted\n");
  hub.commit("acme/kept", { "a.md": "# A\n\ntheirs\n" });
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.state, "edited");
  assert.equal(readFileSync(file, "utf8"), "# A\n\naccepted\n");
});

test("a copy that was deleted by hand and comes back is no change either", async () => {
  hub.repo("acme/again", { "a.md": "a1\n", "b.md": "b\n" });
  const a = app();
  await a.add("Reading", "acme/again");
  await look(a.commands, a.project);
  rmSync(copyRoot(a), { recursive: true });
  hub.commit("acme/again", { "a.md": "a2\n" });
  assert.equal((await a.run<GithubUpdate[]>({ cmd: "github.update" }))[0]!.state, "updated");
  assert.deepEqual(await noticed(a), { changes: [], needs: [] });
});

test("check on a copy: the rest of the repository is not called broken, a missing file is", async () => {
  hub.repo("acme/part", {
    "docs/a.md": "# A\n\n![x](../img/x.png)\n[rest](../README.md)\n[folder](../src)\n[gone](../none.md)\n[near](missing.md)\n",
    "README.md": "# Read\n",
    "src/x.ts": "x\n",
    "img/x.png": "x",
  });
  const a = app();
  await a.add("Reading", "https://github.com/acme/part/tree/main/docs");
  const answer = await a.run<CheckAnswer>({ cmd: "check.run", project: "Reading", path: null });
  assert.deepEqual(answer.problems.map((p) => [p.line, p.rule]), [[6, "link"], [7, "link"]]);
});

test("github jobs, retry and cancel work from the command line", async () => {
  hub.repo("acme/later", { "a.md": "a\n" });
  hub.private_.set("acme/later", ["nobody"]);
  const a = app();
  const jobs = (): Promise<GithubJobInfo[]> => a.run({ cmd: "github.jobs", project: "Reading" });
  const act = (action: "retry" | "cancel", job: string): Promise<unknown> => a.run({ cmd: "github.job", action, job });
  const failed = async (): Promise<void> => {
    await githubCall(a.commands, a.project, { cmd: "add", link: "acme/later" });
    await until(() => a.commands.github.state(a.project).jobs[0]?.error != null, "it failed");
  };
  await failed();
  const [job] = await jobs();
  assert.deepEqual([job!.project, job!.link], ["Reading", "acme/later"]);
  await fails(act("retry", "9"), "not_found", /"9"/);
  await act("cancel", "1");
  assert.deepEqual(await jobs(), []);
  await failed();
  hub.private_.delete("acme/later");
  await act("retry", (await jobs())[0]!.id);
  await until(() => a.project.folders.length === 1, "the folder is there");
  assert.deepEqual(await jobs(), []);
});

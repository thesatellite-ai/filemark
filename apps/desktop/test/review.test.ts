import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CommandContext } from "../src/main/commands/handlers";
import { Commands } from "../src/main/commands";
import { LIMITS, look } from "../src/main/review/changes";
import { reviewCommands } from "../src/cli/commands/review";
import { parseCommandLine } from "../src/cli/parse";
import { reviewCall } from "../src/main/review";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import type { CliRequest, Project } from "../src/shared/contract";
import type { ChangedFile, DecideAnswer, DecidedInfo, FileChanges, NeedRow, NoteDraft, ReviewCall, ReviewCallAnswer, ReviewInfo, ReviewNote, ReviewStatus, UndoneDecision } from "../src/shared/requests/review";
import { READ_KEY } from "../src/shared/shelfKeys";

void testHome;

/** An app with no window open: the disk is read afresh by every command. */
const app = (home: string): { state: AppState; commands: Commands } => {
  const state = new AppState(home);
  const windows = { all: () => [], isOpen: () => false, forProject: () => undefined, focused: () => undefined, fileListeners: new Set(), updateTitle() {}, broadcast() {} } as unknown as WindowManager;
  return { state, commands: new Commands(state, windows) };
};

const LINES = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
const textOf = (lines: string[]): string => `# Plan\n\n## First\n\n${lines.slice(0, 15).join("\n")}\n\n## Second\n\n${lines.slice(15).join("\n")}\n`;
const START = textOf(LINES);
const edited = (changes: Record<number, string>, from = START): string => Object.entries(changes).reduce((t, [n, to]) => t.replace(`line ${n}\n`, `${to}\n`), from);

let stamp = Date.now() - 1_000_000;
/** As another program would: written straight to the disk, always with a new time. */
function outside(path: string, text: string | Buffer): void {
  writeFileSync(path, text);
  stamp += 1000;
  utimesSync(path, stamp / 1000, stamp / 1000);
}

async function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-review-")));
  const home = join(root, "home");
  const site = join(root, "site");
  mkdirSync(join(site, "docs"), { recursive: true });
  const at = (rel: string): string => join(site, rel);
  outside(at("docs/plan.md"), START);
  outside(at("a.md"), "# A\n");
  let { state, commands } = app(home);
  let project = state.addProject([site], "Site");
  await look(commands, project);
  const run = <T>(request: CliRequest): Promise<T> => commands.run(request) as Promise<T>;
  const self = {
    root,
    home,
    site,
    at,
    get ctx(): CommandContext { return commands; },
    get state() { return state; },
    get project(): Project { return project; },
    run,
    window: <C extends ReviewCall>(call: C): Promise<ReviewCallAnswer[C["cmd"]]> => reviewCall(commands, project, call),
    file: (relPath: string) => ({ folderId: project.folders[0]!.id, relPath }),
    list: async (): Promise<ChangedFile[]> => (await run<{ files: ChangedFile[] }>({ cmd: "changes.list", project: "Site", rejected: false })).files,
    show: (rel: string) => run<Omit<FileChanges, "kind"> & { kind: string | null }>({ cmd: "changes.show", path: at(rel) }),
    decide: async (action: "accept" | "reject", rel: string, pieces: string[] = []): Promise<DecideAnswer> =>
      (await run<{ files: DecideAnswer[] }>({ cmd: "changes.decide", action, project: "Site", path: at(rel), pieces })).files[0]!,
    undo: (id: string | null = null) => run<UndoneDecision & { project: string }>({ cmd: "changes.undo", project: "Site", id }),
    /** A window's save, over the text it read. */
    async save(rel: string, text: string) {
      const { editCall } = await import("../src/main/edit/calls");
      const got = await editCall(commands, project, { cmd: "read", entry: self.file(rel) });
      const answer = await editCall(commands, project, { cmd: "save", entry: self.file(rel), text, version: got.version });
      assert.equal(answer.kind, "saved");
    },
    restart() {
      state.flush();
      state.close();
      ({ state, commands } = app(home));
      project = state.projects[0]!;
    },
  };
  return self;
}

test("an edit from outside is on disk at once and shows as pieces with heading and line", async () => {
  const s = await setUp();
  assert.deepEqual(await s.list(), [], "what was there when tracking began is no change");
  outside(s.at("docs/plan.md"), edited({ 3: "three", 20: "twenty" }));
  const [file, ...more] = await s.list();
  assert.equal(more.length, 0);
  assert.equal(file!.kind, "changed");
  const shown = await s.show("docs/plan.md");
  assert.deepEqual(shown.pieces!.map((p) => [p.heading, p.before, p.after]), [["First", ["line 3"], ["three"]], ["Second", ["line 20"], ["twenty"]]]);
  assert.equal(readFileSync(s.at("docs/plan.md"), "utf8").split("\n")[shown.pieces![0]!.line - 1], "three");
});

test("one piece accepted, one rejected, while the file is edited again and again", async () => {
  const s = await setUp();
  const plan = s.at("docs/plan.md");
  outside(plan, edited({ 3: "three" }));
  await s.list();
  // The program goes on without waiting.
  outside(plan, edited({ 3: "three", 20: "twenty" }));
  const [first, second] = (await s.show("docs/plan.md")).pieces!;
  // And once more, after the reader looked.
  outside(plan, edited({ 3: "three", 20: "twenty", 28: "late" }));
  const accepted = await s.decide("accept", "docs/plan.md", [first!.id]);
  assert.deepEqual([accepted.done, accepted.left], [1, 2]);
  const rejected = await s.decide("reject", "docs/plan.md", [second!.id]);
  assert.deepEqual([rejected.done, rejected.left], [1, 1]);
  assert.equal(readFileSync(plan, "utf8"), edited({ 3: "three", 28: "late" }), "only the rejected lines went back");
  assert.deepEqual((await s.show("docs/plan.md")).pieces!.map((p) => p.after), [["late"]]);
  const { rejected: log } = await s.run<{ rejected: DecidedInfo[] }>({ cmd: "changes.list", project: "Site", rejected: true });
  assert.deepEqual(log.map((d) => d.pieces), [[{ line: second!.line, before: ["line 20"], after: ["twenty"] }]]);
  // The window keeps showing both decisions, to take them back, when nothing waits any more.
  await s.decide("accept", "docs/plan.md", []);
  const shown = await s.window({ cmd: "changes", file: s.file("docs/plan.md") });
  assert.deepEqual([shown.waiting, shown.decided.map((d) => d.action)], [null, ["accepted", "rejected", "accepted"]]);
});

test("a reject never writes over newer text at its place, and says so", async () => {
  const s = await setUp();
  const plan = s.at("docs/plan.md");
  outside(plan, edited({ 3: "three" }));
  const [piece] = (await s.show("docs/plan.md")).pieces!;
  const newer = edited({ 3: "three, but better" });
  outside(plan, newer);
  await assert.rejects(s.decide("reject", "docs/plan.md", [piece!.id]), /not in .* any more.*Nothing was written/s);
  assert.equal(readFileSync(plan, "utf8"), newer);
});

test("a reject can be undone, also after another edit elsewhere, but not over a newer one there", async () => {
  const s = await setUp();
  const plan = s.at("docs/plan.md");
  outside(plan, edited({ 3: "three" }));
  await s.decide("reject", "docs/plan.md");
  assert.equal(readFileSync(plan, "utf8"), START);
  assert.deepEqual(await s.list(), []);
  outside(plan, edited({ 28: "late" }));
  const undone = await s.undo();
  assert.deepEqual({ ...undone, id: typeof undone.id }, { project: "Site", path: plan, action: "rejected", id: "string", pieces: 1, file: "written", waiting: true });
  assert.equal(readFileSync(plan, "utf8"), edited({ 3: "three", 28: "late" }));
  assert.equal((await s.show("docs/plan.md")).pieces!.length, 2, "it waits again");
  await assert.rejects(s.undo(), /Nothing to undo/);

  const again = await s.decide("reject", "docs/plan.md", [(await s.show("docs/plan.md")).pieces![0]!.id]);
  const other = edited({ 3: "somebody else", 28: "late" });
  outside(plan, other);
  await assert.rejects(s.undo(again.id), /changed at the same place/);
  assert.equal(readFileSync(plan, "utf8"), other);
});

test("an accept can be undone and writes nothing to the file", async () => {
  const s = await setUp();
  const plan = s.at("docs/plan.md");
  outside(plan, edited({ 3: "three" }));
  const before = statSync(plan).mtimeMs;
  await s.decide("accept", "docs/plan.md");
  assert.deepEqual(await s.list(), []);
  await s.undo();
  assert.equal((await s.show("docs/plan.md")).pieces!.length, 1);
  assert.equal(statSync(plan).mtimeMs, before);
});

test("reject and undo put back the exact bytes, whatever line endings the file has", async () => {
  const s = await setUp();
  const rows = Array.from({ length: 40 }, (_, i) => `row ${i + 1}`);
  const bom = "\uFEFF";
  const starts: Record<string, string> = {
    crlf: `${rows.join("\r\n")}\r\n`,
    "crlf without a last line break": rows.join("\r\n"),
    "crlf and lf": rows.map((r, i) => `${r}${i % 3 ? "\r\n" : "\n"}`).join(""),
    "cr alone": `${rows.join("\r")}\r`,
    "crlf with a bom": `${bom}${rows.join("\r\n")}\r\n`,
    "lf with a bom and a cr inside a line": `${bom}${rows.join("\n").replace("row 5", "row\r5")}`,
  };
  for (const [name, start] of Object.entries(starts)) {
    const rel = `docs/${name.replaceAll(" ", "-")}.md`;
    const path = s.at(rel);
    outside(path, start);
    await s.decide("accept", rel);
    // As the report found it: another program put text between a "\r" and its "\n", so one CR is left alone.
    const changed = start.includes("row 35\r\n") ? start.replace("row 35\r\n", "row 35\r CHANGEDFAR\n") : start.replace("row 35", "row 35 CHANGEDFAR");
    outside(path, changed);
    const pieces = (await s.show(rel)).pieces!;
    assert.equal(pieces.length, 1, `${name}: one piece`);
    assert.equal(pieces[0]!.before.length, 1, `${name}: of one line`);
    assert.doesNotMatch(pieces[0]!.after.join(""), /\r/, `${name}: shown without a CR`);
    await s.decide("reject", rel);
    assert.ok(readFileSync(path).equals(Buffer.from(start)), `${name}: the reject put back every byte`);
    await s.undo();
    assert.ok(readFileSync(path).equals(Buffer.from(changed)), `${name}: the undo put back every byte`);
    await s.decide("accept", rel);
  }
});

test("a save in a window keeps a CRLF file's later change to one piece", async () => {
  const s = await setUp();
  const path = s.at("docs/win.md");
  const start = "one\r\ntwo\r\nthree\r\nfour\r\n";
  outside(path, start);
  await s.decide("accept", "docs/win.md");
  await s.save("docs/win.md", "one\ntwo, mine\nthree\nfour\n");
  assert.equal(readFileSync(path, "utf8"), "one\r\ntwo, mine\r\nthree\r\nfour\r\n");
  assert.deepEqual(await s.list(), []);
  outside(path, "one\r\ntwo, mine\r\nthree\r\nfour, theirs\r\n");
  assert.deepEqual((await s.show("docs/win.md")).pieces!.map((p) => [p.before, p.after]), [[["four"], ["four, theirs"]]]);
  await s.decide("reject", "docs/win.md");
  assert.equal(readFileSync(path, "utf8"), "one\r\ntwo, mine\r\nthree\r\nfour\r\n");
});

test("texts kept by an older version without their line endings are no change, and are kept exactly after", async () => {
  const s = await setUp();
  const path = s.at("docs/old.md");
  const start = "# Old\r\n\r\none\r\ntwo\r\n";
  outside(path, start);
  await s.decide("accept", "docs/old.md");
  s.state.flush();
  // As before version 2: the kept text had "\n" for "\r\n".
  const file = join(s.home, "review", `${s.project.id}.json`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as { version: number; seen: Record<string, { base: string }> };
  const id = `${s.project.folders[0]!.id}:docs/old.md`;
  const loose = s.state.reviewTexts(s.project.id).keep(start.replaceAll("\r\n", "\n"));
  s.state.close();
  writeFileSync(file, JSON.stringify({ ...raw, version: 1, seen: { ...raw.seen, [id]: { ...raw.seen[id], base: loose } } }));
  s.restart();
  outside(path, start);
  assert.deepEqual(await s.list(), [], "the same text is no change");
  outside(path, "# Old\r\n\r\none\r\ntwo\r CHANGEDFAR\n");
  assert.equal((await s.show("docs/old.md")).pieces!.length, 1);
  await s.decide("reject", "docs/old.md");
  assert.equal(readFileSync(path, "utf8"), start);
});

test("text saved in a window is no change; a change that waits stays one", async () => {
  const s = await setUp();
  await s.save("docs/plan.md", edited({ 5: "mine" }));
  assert.deepEqual(await s.list(), []);
  outside(s.at("docs/plan.md"), edited({ 5: "mine", 20: "twenty" }));
  await s.list();
  await s.save("docs/plan.md", edited({ 5: "mine", 8: "mine too", 20: "twenty" }));
  assert.deepEqual((await s.show("docs/plan.md")).pieces!.map((p) => p.after), [["twenty"]]);
  await s.decide("reject", "docs/plan.md");
  assert.equal(readFileSync(s.at("docs/plan.md"), "utf8"), edited({ 5: "mine", 8: "mine too" }), "the user's own text stays");
});

test("files made or changed with filemark file commands are the user's own, unless a review is open", async () => {
  const s = await setUp();
  const needs = () => s.run<NeedRow[]>({ cmd: "needs.list" });
  await s.run({ cmd: "file.new", path: s.at("notes/fresh.md"), text: "# f" } as never);
  await s.run({ cmd: "file.write", path: s.at("a.md"), text: "# A changed\n", create: false, force: false } as never);
  await s.run({ cmd: "file.mkdir", path: s.at("drafts") } as never);
  await s.run({ cmd: "file.copy", paths: [s.at("a.md")], to: s.at("drafts") } as never);
  await s.run({ cmd: "file.duplicate", paths: [s.at("a.md")] } as never);
  await s.run({ cmd: "file.delete", paths: [s.at("a copy.md")], recursive: false } as never);
  assert.deepEqual(await s.list(), [], "nothing listed as changed by other programs");
  assert.ok(!JSON.stringify(await needs()).includes("fresh.md"), "nor as a new file that needs you");
  const { editCall } = await import("../src/main/edit/calls");
  await editCall(s.ctx, s.project, { cmd: "create", parent: s.file(""), name: "mine.md", kind: "file", text: "hi\n" });
  assert.deepEqual(await s.list(), []);
  // While a review is open, an agent's file write is an edit to review.
  await s.run<ReviewInfo>({ cmd: "review.request", paths: [s.at("docs/plan.md")], message: "Look" });
  await s.run({ cmd: "file.write", path: s.at("docs/plan.md"), text: edited({ 3: "three" }), create: false, force: false } as never);
  await s.run({ cmd: "file.new", path: s.at("agent.md"), text: "# by the agent\n" } as never);
  assert.deepEqual((await s.list()).map((f) => [f.kind, f.path]).sort(), [["added", s.at("agent.md")], ["changed", s.at("docs/plan.md")]]);
  assert.deepEqual((await s.show("docs/plan.md")).pieces!.map((p) => p.after), [["three"]]);
});

test("new, deleted and renamed files", async () => {
  const s = await setUp();
  outside(s.at("new.md"), "# New\n");
  rmSync(s.at("a.md"));
  renameSync(s.at("docs/plan.md"), s.at("docs/renamed.md"));
  assert.deepEqual((await s.list()).map((f) => [f.kind, f.path]).sort(), [["added", s.at("new.md")], ["removed", s.at("a.md")]]);
  // The text from before goes with the file.
  outside(s.at("docs/renamed.md"), edited({ 3: "three" }));
  assert.equal((await s.show("docs/renamed.md")).pieces!.length, 1);
  await s.decide("reject", "a.md");
  assert.equal(readFileSync(s.at("a.md"), "utf8"), "# A\n");
  await s.decide("reject", "new.md");
  assert.ok(!existsSync(s.at("new.md")));
  await s.undo();
  assert.equal(readFileSync(s.at("new.md"), "utf8"), "# New\n");
});

test("everything is still there after a restart, also edits made while closed", async () => {
  const s = await setUp();
  const plan = s.at("docs/plan.md");
  const asked = await s.run<ReviewInfo>({ cmd: "review.request", paths: [plan], message: "Look" });
  await s.window({ cmd: "notes-save", file: s.file("docs/plan.md"), notes: [NOTE] });
  outside(plan, edited({ 3: "three" }));
  await s.list();
  s.restart();
  outside(plan, edited({ 3: "three", 20: "twenty" }));
  const pieces = (await s.show("docs/plan.md")).pieces!;
  assert.equal(pieces.length, 2);
  await s.decide("reject", "docs/plan.md", [pieces[0]!.id]);
  s.restart();
  await s.undo();
  assert.equal(readFileSync(plan, "utf8"), edited({ 3: "three", 20: "twenty" }));
  const status = await s.run<ReviewStatus>({ cmd: "review.status", id: asked.id });
  assert.equal(status.state, "open");
  assert.equal(status.notes[0]!.text, NOTE.text);
});

test("a large or binary file is only told to have changed", async () => {
  const s = await setUp();
  outside(s.at("a.md"), "x".repeat(LIMITS.fileBytes + 200 * 1024));
  outside(s.at("docs/plan.md"), Buffer.from([0x23, 0, 1, 2, 0, 0xff]));
  for (const rel of ["a.md", "docs/plan.md"]) {
    const shown = await s.show(rel);
    assert.equal(shown.kind, "changed");
    assert.equal(shown.pieces, null);
    assert.ok(shown.why);
    if (rel === "a.md") assert.equal(shown.why, "Filemark keeps the earlier text only of files up to 1 MB, and this one is 1.2 MB, so its change can't be shown in pieces or rejected.");
    await assert.rejects(s.decide("reject", rel), /can't be put back/);
    await s.decide("accept", rel);
  }
  assert.deepEqual(await s.list(), []);
});

test("hundreds of files at once are one line; going back leaves none", async () => {
  const s = await setUp();
  for (let i = 0; i < 300; i++) outside(s.at(`docs/f${i}.md`), `# ${i}\n`);
  await s.run({ cmd: "changes.decide", action: "accept", project: "Site", path: null, pieces: [] });
  assert.deepEqual(await s.list(), []);
  for (let i = 0; i < 300; i++) outside(s.at(`docs/f${i}.md`), `# ${i} on a branch\n`);
  const started = Date.now();
  const files = await s.list();
  assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  assert.equal(files.length, 300);
  assert.equal(new Set(files.map((f) => f.together)).size, 1);
  const rows = (await s.run<NeedRow[]>({ cmd: "needs.list" })).filter((r) => r.kind !== "added");
  assert.deepEqual(rows.map((r) => [r.kind, r.count]), [["together", 300]]);
  for (let i = 0; i < 300; i++) outside(s.at(`docs/f${i}.md`), `# ${i}\n`);
  assert.deepEqual(await s.list(), []);
  assert.deepEqual(await s.run({ cmd: "needs.list" }), []);
});

test("kept texts are bounded and swept", async () => {
  const s = await setUp();
  const { fileBytes, projectFiles } = LIMITS;
  const dir = s.state.reviewTexts(s.project.id).dir;
  assert.ok(dir.startsWith(s.home));
  assert.equal(readdirSync(dir).length, 2);
  try {
    LIMITS.projectFiles = 1;
    const other = join(s.root, "other");
    mkdirSync(other);
    for (let i = 0; i < 5; i++) outside(join(other, `${i}.md`), `text ${i}`);
    const project = s.state.addProject([other], "Other");
    await look(s.ctx, project);
    assert.equal(readdirSync(s.state.reviewTexts(project.id).dir).length, 1);
  } finally {
    Object.assign(LIMITS, { fileBytes, projectFiles });
  }
  s.state.removeProject(s.project.id);
  s.state.flush();
  assert.ok(!existsSync(dir), "a removed project keeps nothing");
});

const NOTE: NoteDraft = { id: "n-000001", quote: "line 3", heading: "First", line: "7", anchorIndex: 2, text: "Say why" };

test("a review: asked, noted, answered, read by the one who asked", async () => {
  const s = await setUp();
  const plan = s.at("docs/plan.md");
  const asked = await s.run<ReviewInfo>({ cmd: "review.request", paths: [plan, s.at("a.md")], message: "Is this right?" });
  assert.equal(asked.state, "open");
  assert.deepEqual((await s.window({ cmd: "file", file: s.file("docs/plan.md") })).requests.map((r) => r.message), ["Is this right?"]);
  const first = await s.run<ReviewStatus>({ cmd: "review.wait", id: asked.id, timeoutMs: 20 });
  assert.equal(first.timedOut, true);
  const waiting = s.run<ReviewStatus>({ cmd: "review.wait", id: asked.id, timeoutMs: 5000 });
  await s.window({ cmd: "notes-save", file: s.file("docs/plan.md"), notes: [NOTE] });
  // Nothing else is held up meanwhile.
  outside(plan, edited({ 20: "twenty" }));
  assert.equal((await s.list()).length, 1);
  await s.window({ cmd: "done", id: asked.id, answer: "One thing" });
  const status = await waiting;
  assert.deepEqual([status.state, status.answer, status.timedOut], ["done", "One thing", false]);
  assert.deepEqual(status.notes.map((n) => [n.path, n.heading, n.line, n.quote, n.text]), [[plan, "First", 7, "line 3", "Say why"]]);

  const replied = await s.run<ReviewNote>({ cmd: "review.reply", note: NOTE.id, text: "Done", resolve: true });
  assert.equal(replied.resolved, true);
  // The panel saves its list again: replies and marks are not lost.
  await s.window({ cmd: "notes-save", file: s.file("docs/plan.md"), notes: [{ ...NOTE, text: "Say why, please" }] });
  const [note] = await s.run<ReviewNote[]>({ cmd: "review.notes", path: plan });
  assert.deepEqual([note!.text, note!.resolved, note!.replies[0]!.text], ["Say why, please", true, "Done"]);
  await assert.rejects(s.run({ cmd: "review.done", id: asked.id, answer: "" }), /done already/);
});

test("notes and reviews follow a file renamed in Filemark", async () => {
  const s = await setUp();
  const asked = await s.run<ReviewInfo>({ cmd: "review.request", paths: [s.at("docs/plan.md")], message: "" });
  await s.window({ cmd: "notes-save", file: s.file("docs/plan.md"), notes: [NOTE] });
  await s.run({ cmd: "file.rename", path: s.at("docs/plan.md"), name: "later.md" } as never);
  const status = await s.run<ReviewStatus>({ cmd: "review.status", id: asked.id });
  assert.deepEqual([status.files[0]!.path, status.notes.length], [s.at("docs/later.md"), 1]);
  assert.deepEqual(await s.list(), []);
});

test("needs you: newest first, gone once read or cleared, back with the next change", async () => {
  const s = await setUp();
  s.state.shelf(s.project.id).value[READ_KEY] = { since: 0, read: {} };
  outside(s.at("a.md"), "# A2\n");
  await look(s.ctx, s.project);
  const asked = await s.run<ReviewInfo>({ cmd: "review.request", paths: [s.at("docs/plan.md")], message: "Look" });
  let rows = await s.run<NeedRow[]>({ cmd: "needs.list" });
  assert.deepEqual(rows.map((r) => [r.kind, r.files[0]!.path, r.reason]), [["review", s.at("docs/plan.md"), "Look"], ["changed", s.at("a.md"), "Changed since you last read it"]]);
  // Reading it takes it out, and leaves it in the changes.
  const id = `${s.project.folders[0]!.id}:a.md`;
  s.state.shelf(s.project.id).value[READ_KEY] = { since: 0, read: { [id]: Date.now() } };
  assert.equal((await s.run<NeedRow[]>({ cmd: "needs.list" })).length, 1);
  assert.equal((await s.list()).length, 1);
  await s.run({ cmd: "needs.clear", row: asked.id });
  assert.deepEqual(await s.run({ cmd: "needs.list" }), []);
  assert.equal((await s.run<ReviewStatus>({ cmd: "review.status", id: asked.id })).state, "open", "cleared is not answered");
  writeFileSync(s.at("a.md"), "# A3\n");
  utimesSync(s.at("a.md"), Date.now() / 1000 + 5, Date.now() / 1000 + 5);
  rows = await s.run<NeedRow[]>({ cmd: "needs.list" });
  assert.deepEqual(rows.map((r) => r.kind), ["changed"]);
  await assert.rejects(s.run({ cmd: "needs.clear", row: "/nowhere.md" }), /Nothing in the list/);
  // The short id of the text table does the same as the path.
  assert.match(rows[0]!.short, /^c-[0-9a-f]{8}$/);
  const table = reviewCommands.find((c) => c.name === "needs list")!.render!(rows as never);
  assert.ok(table.includes(rows[0]!.short), table);
  const clear = parseCommandLine(["needs", "clear", rows[0]!.short]);
  await s.run((clear as { request: CliRequest }).request);
  assert.deepEqual(await s.run({ cmd: "needs.list" }), []);
});

test("state that is odd or from another version never costs the rest", async () => {
  const s = await setUp();
  await s.window({ cmd: "notes-save", file: s.file("a.md"), notes: [NOTE] });
  s.state.flush();
  const file = join(s.home, "review", `${s.project.id}.json`);
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  s.state.close();
  writeFileSync(file, JSON.stringify({ ...raw, requests: [{ odd: 1 }], decided: "x", seen: { bad: 3 } }));
  const { state, commands } = app(s.home);
  const notes = (await commands.run({ cmd: "review.notes", path: s.at("a.md") })) as ReviewNote[];
  assert.equal(notes.length, 1);
  assert.deepEqual(state.review(state.projects[0]!.id).value.requests, []);
});

test("a project that matches nothing lists every folder of each project, not only the first", async () => {
  const s = await setUp();
  const two = join(s.root, "two");
  mkdirSync(two);
  s.state.addFolder(s.project, two);
  assert.throws(() => s.ctx.find(join(s.root, "nowhere")), (e: Error) => e.message.includes(`Site  ${s.site}, ${two}`));
});

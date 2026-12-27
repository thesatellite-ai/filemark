import "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import type { CommandContext } from "../src/main/commands/handlers";
import { linksHandlers } from "../src/main/commands/links";
import { editCall } from "../src/main/edit/calls";
import { updateLinks, withFixes } from "../src/main/linkMoves";
import { linkCall } from "../src/main/links";
import { foldersContaining } from "../src/main/match";
import { AppState } from "../src/main/state";
import type { Project } from "../src/shared/contract";
import type { LinksRequest, LinksUpdate } from "../src/shared/requests/links";


function setUp(files: Record<string, string>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-linkmoves-")));
  const state = new AppState(join(root, "state"));
  const site = join(root, "site");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(site, rel)), { recursive: true });
    writeFileSync(join(site, rel), text);
  }
  const project = state.addProject([site], "Site");
  const ctx = {
    state,
    find: () => project,
    locate(path: string) {
      const m = foldersContaining([project], path).find((x) => x.relPath !== "")!;
      return { project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    pathOf: (p: Project, file: { folderId: string; relPath: string }) => join(p.folders.find((f) => f.id === file.folderId)!.path, file.relPath),
    windows: { isOpen: () => false, forProject: () => undefined, updateTitle() {} },
  } as unknown as CommandContext;
  const at = (rel: string) => join(site, rel);
  const read = (rel: string) => readFileSync(at(rel), "utf8");
  const move = (from: string, to: string) => {
    mkdirSync(dirname(at(to)), { recursive: true });
    renameSync(at(from), at(to));
    return { from: at(from), to: at(to) };
  };
  const cli = (r: Extract<LinksRequest, { cmd: "links.update" }>) => (linksHandlers["links.update"] as (r: LinksRequest, c: CommandContext) => Promise<LinksUpdate>)(r, ctx);
  return { root, state, project, ctx, at, read, move, cli, site };
}

test("links to a renamed file follow it, in the style they were written", async () => {
  const { ctx, read, move } = setUp({
    "docs/plan.md": "# Plan\n## Setup\n",
    "index.md": [
      "See [the plan](docs/plan.md) and [setup](./docs/plan.md#setup).",
      "Short: [plan](docs/plan) and line [12](docs/plan.md:12) and [from top](/docs/plan.md).",
      "Wiki [[plan]] and [[plan#Setup|the setup]] and [[docs/plan]].",
      "[ref]: docs/plan.md",
      '<a href="docs/plan.md">html</a>',
      "`[code](docs/plan.md)` and [web](https://example.com/docs/plan.md)",
      "",
      "```",
      "[fenced](docs/plan.md)",
      "```",
    ].join("\n"),
    "docs/other.md": "[back](../index.md) and [plan](plan.md)\r\n[same](./plan.md)\r\n",
  });
  const moves = [move("docs/plan.md", "docs/roadmap.md")];
  const dry = await updateLinks(ctx, moves, false);
  assert.equal(dry.written, false);
  assert.equal(read("index.md").includes("roadmap"), false, "a dry run writes nothing");
  const done = await updateLinks(ctx, moves, true);
  assert.equal(done.count, dry.count);
  assert.deepEqual(read("index.md").split("\n"), [
    "See [the plan](docs/roadmap.md) and [setup](./docs/roadmap.md#setup).",
    "Short: [plan](docs/roadmap) and line [12](docs/roadmap.md:12) and [from top](/docs/roadmap.md).",
    "Wiki [[roadmap]] and [[roadmap#Setup|the setup]] and [[docs/roadmap]].",
    "[ref]: docs/roadmap.md",
    '<a href="docs/roadmap.md">html</a>',
    "`[code](docs/plan.md)` and [web](https://example.com/docs/plan.md)",
    "",
    "```",
    "[fenced](docs/plan.md)",
    "```",
  ]);
  // Line endings stay as they were.
  assert.equal(read("docs/other.md"), "[back](../index.md) and [plan](roadmap.md)\r\n[same](./roadmap.md)\r\n");
  // Run again: nothing left.
  assert.equal((await updateLinks(ctx, moves, true)).count, 0);
});

test("a moved document keeps its own links working, and a moved folder takes its README links", async () => {
  const { ctx, read, move } = setUp({
    "a.md": "[guide](guide/) and [inside](guide/setup.md) and [[setup]]",
    "guide/README.md": "# Guide\n[home](../a.md) and [sib](setup.md)",
    "guide/setup.md": "# Setup",
    "notes/n.md": "[a](../a.md) [broken](../nothing.md) [ext](~/elsewhere.md)",
  });
  const moves = [move("guide", "manual/guide"), move("notes/n.md", "n.md")];
  await updateLinks(ctx, moves, true);
  assert.equal(read("a.md"), "[guide](manual/guide/) and [inside](manual/guide/setup.md) and [[setup]]");
  assert.equal(read("manual/guide/README.md"), "# Guide\n[home](../../a.md) and [sib](setup.md)");
  // Broken before and outside the project: left alone.
  assert.equal(read("n.md"), "[a](a.md) [broken](../nothing.md) [ext](~/elsewhere.md)");
});

test("spaces and %-encoding are kept, and a wikilink that would be ambiguous gets its folder", async () => {
  const { ctx, read, move } = setUp({
    "a.md": "[x](my%20notes/old.md) and [[old]] and [y](<b/c.md>)",
    "my notes/old.md": "x",
    "other/new.md": "x",
    "b/c.md": "x",
  });
  const moves = [move("my notes/old.md", "my notes/new.md"), move("b/c.md", "b b/c.md")];
  await updateLinks(ctx, moves, true);
  assert.equal(read("a.md"), "[x](my%20notes/new.md) and [[my notes/new]] and [y](<b%20b/c.md>)");
});

test("a document with unsaved text in a window is left alone and listed", async () => {
  const { ctx, project, read, move, at } = setUp({ "a.md": "[p](p.md)", "p.md": "x" });
  await editCall(ctx, project, { cmd: "unsaved-set", entry: { path: at("a.md") }, text: "typing", version: null });
  const r = await updateLinks(ctx, [move("p.md", "q.md")], true);
  assert.equal(r.count, 0);
  assert.match(r.files[0]!.skipped ?? "", /unsaved text/);
  assert.equal(read("a.md"), "[p](p.md)");
});

test("a link through a symlinked document stays a symlink, and the window may only name its own moves", async () => {
  const { ctx, project, read, move, at, root } = setUp({ "p.md": "x" });
  const outside = join(root, "dotfiles");
  mkdirSync(outside);
  writeFileSync(join(outside, "a.md"), "[p](p.md)");
  symlinkSync(join(outside, "a.md"), at("a.md"));
  const moves = [move("p.md", "q.md")];
  await linkCall(ctx, project, { cmd: "update", moves });
  assert.equal(read("a.md"), "[p](q.md)");
  assert.equal(readFileSync(join(outside, "a.md"), "utf8"), "[p](q.md)");
  await assert.rejects(linkCall(ctx, project, { cmd: "moved", moves: [{ from: "/x/a.md", to: "/x/b.md" }] }), /end in this project/);
});

test("links update from the command line checks the move first", async () => {
  const { read, move, at, cli } = setUp({ "a.md": "[p](p.md)", "p.md": "x", "keep.md": "x" });
  await assert.rejects(cli({ cmd: "links.update", from: at("p.md"), to: at("q.md"), dryRun: true }), /Nothing is at/);
  await assert.rejects(cli({ cmd: "links.update", from: at("keep.md"), to: at("p.md"), dryRun: true }), /still there/);
  move("p.md", "q.md");
  const dry = await cli({ cmd: "links.update", from: at("p.md"), to: at("q.md"), dryRun: true });
  assert.deepEqual(dry.files.map((f) => f.fixes), [[{ line: 1, from: "p.md", to: "q.md" }]]);
  assert.equal(read("a.md"), "[p](p.md)");
  await cli({ cmd: "links.update", from: at("p.md"), to: at("q.md"), dryRun: false });
  assert.equal(read("a.md"), "[p](q.md)");
});

test("withFixes touches only the link, not the same text elsewhere on the line", () => {
  assert.equal(withFixes("p.md [p](p.md) p.md", [{ line: 1, from: "p.md", to: "q.md" }]), "p.md [p](q.md) p.md");
  assert.equal(withFixes("a\n[[Old|x]] Old", [{ line: 2, from: "Old", to: "New" }]), "a\n[[New|x]] Old");
});

test("a project added through a linked folder finds moves named by the real path, and the other way round", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-linkmoves-")));
  const real = join(root, "real");
  mkdirSync(real);
  writeFileSync(join(real, "a.md"), "[p](p.md)");
  writeFileSync(join(real, "p.md"), "x");
  symlinkSync(real, join(root, "via"));
  const state = new AppState(join(root, "state"));
  state.addProject([join(root, "via")], "Via");
  const ctx = { state } as unknown as CommandContext;
  renameSync(join(real, "p.md"), join(real, "q.md"));
  const r = await updateLinks(ctx, [{ from: join(real, "p.md"), to: join(real, "q.md") }], true);
  assert.equal(r.count, 1);
  assert.equal(r.files[0]!.path, join(root, "via", "a.md"));
  assert.equal(readFileSync(join(real, "a.md"), "utf8"), "[p](q.md)");
});

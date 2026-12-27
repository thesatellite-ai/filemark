import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { parseCommandLine } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { UserError } from "../src/main/errors";
import { writeImages } from "../src/main/images";
import { AppState } from "../src/main/state";
import type { AppWindow, Drawing, WindowManager } from "../src/main/windows";
import type { CliRequest, CliResponse, WindowRequest } from "../src/shared/contract";
import type { ExportedImages, ImagesRequest } from "../src/shared/requests/images";

const folder = (): string => realpathSync(mkdtempSync(join(tmpdir(), "filemark-images-")));
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const failsWith = (code: string, pattern: RegExp) => (err: unknown) => err instanceof UserError && err.code === code && pattern.test(err.message);

const requestOf = (...argv: string[]): ImagesRequest => {
  const parsed = parseCommandLine(["export", "images", ...argv]) as { kind: string; request: CliRequest };
  assert.equal(parsed.kind, "request", argv.join(" "));
  return parsed.request as ImagesRequest;
};

test("an image never writes over a file, unless asked to", async () => {
  const dir = join(folder(), "new", "deep");
  const a = [{ name: "map.png", data: bytes("one") }];
  assert.deepEqual(await writeImages(dir, a, false), [join(dir, "map.png")]);
  assert.deepEqual(await writeImages(dir, [{ name: "map.png", data: bytes("two") }], false), [join(dir, "map-2.png")]);
  assert.equal(readFileSync(join(dir, "map.png"), "utf8"), "one");
  assert.deepEqual(await writeImages(dir, [{ name: "map.png", data: bytes("three") }], true), [join(dir, "map.png")]);
  assert.equal(readFileSync(join(dir, "map.png"), "utf8"), "three");
  assert.deepEqual(readdirSync(dir).sort(), ["map-2.png", "map.png"]);
});

test("a page can write images only, and only into the folder", async () => {
  const dir = folder();
  for (const name of ["../map.png", "/tmp/map.png", "a/b.png", ".map.png", "run.command", "map.png\0", "map", "", 5 as unknown as string])
    await assert.rejects(writeImages(dir, [{ name: "good.png", data: bytes("x") }, { name, data: bytes("x") }], false), failsWith("invalid", /name/), String(name));
  assert.deepEqual(readdirSync(dir), [], "nothing is written when one name is refused");
});

test("a folder that can't be made says so", async () => {
  const dir = folder();
  writeFileSync(join(dir, "taken"), "x");
  await assert.rejects(writeImages(join(dir, "taken"), [{ name: "a.png", data: bytes("x") }], false), failsWith("disk", /taken/));
});

test("export images reads its options", () => {
  const plain = requestOf("/docs/Big plan.md");
  assert.deepEqual(plain, { cmd: "export.images", path: "/docs/Big plan.md", out: join(process.cwd(), "Big plan-images"), format: "png", only: [], replace: false });
  const full = requestOf("/docs/a.md", "--out", "/tmp/x", "--format", "svg", "--only", "diagrams,charts", "--only", "charts", "--replace");
  assert.deepEqual([full.out, full.format, full.only, full.replace], ["/tmp/x", "svg", ["diagrams", "charts"], true]);
  assert.throws(() => requestOf("/docs/a.md", "--format", "jpg"), /--format takes png, svg/);
  assert.throws(() => requestOf("/docs/a.md", "--only", "tables"), /--only takes diagrams, charts, images/);
  assert.throws(() => requestOf("/docs/a.md", "--out", ""), /--out needs a folder/);
});

test("export images starts the app without windows, and no other command does", () => {
  assert.deepEqual(allCommands.filter((c) => c.withoutWindows).map((c) => c.name), ["export images"]);
});

/** Windows that note what they are asked to draw. */
function setUp(answer: CliResponse) {
  const root = folder();
  mkdirSync(join(root, "site"));
  mkdirSync(join(root, "far"));
  for (const file of ["site/a.md", "far/b.md", "far/c.bin"]) writeFileSync(join(root, file), "# A\n");
  const state = new AppState(join(root, "state"));
  state.addProject([join(root, "site")], "Site");
  const drawn: { drawing: Drawing; request: WindowRequest }[] = [];
  const windows = {
    isOpen: () => false,
    draw: async (drawing: Drawing, use: (win: AppWindow) => Promise<unknown>) =>
      use({ request: async (request: WindowRequest) => (drawn.push({ drawing, request }), answer) } as unknown as AppWindow),
  } as unknown as WindowManager;
  const commands = new Commands(state, windows);
  const run = (...argv: string[]): Promise<ExportedImages> => commands.run(requestOf(...argv)) as Promise<ExportedImages>;
  return { root, state, drawn, run };
}

test("a file is drawn in its project, and one in no project by itself", async () => {
  const { root, state, drawn, run } = setUp({ ok: true, data: { files: [{ path: "/x/map.png", kind: "diagram" }], skipped: [] } });
  const before = JSON.stringify(state.projects);
  const out = join(root, "out");
  assert.deepEqual(await run(join(root, "site/a.md"), "--out", out, "--only", "charts"), { path: join(root, "site/a.md"), folder: out, files: [{ path: "/x/map.png", kind: "diagram" }], skipped: [] });
  await run(join(root, "far/b.md"), "--out", out, "--replace");
  assert.deepEqual(drawn.map((d) => [d.drawing.project.name, d.drawing.file.relPath, d.drawing.dir, d.drawing.replace]), [["Site", "a.md", out, false], ["far", "b.md", out, true]]);
  assert.deepEqual(drawn[0]!.request, { ask: "images.export", file: drawn[0]!.drawing.file, format: "png", only: ["charts"] });
  assert.equal(JSON.stringify(state.projects), before, "the file joined no project");
});

test("what can't be drawn is said", async () => {
  const { root, drawn, run } = setUp({ ok: false, error: { code: "internal", message: "It broke." } });
  await assert.rejects(run(join(root, "far/none.md")), failsWith("not_found", /no file/));
  await assert.rejects(run(join(root, "site")), failsWith("not_found", /no file/));
  await assert.rejects(run(join(root, "far/c.bin")), failsWith("not_supported", /does not show/));
  assert.equal(drawn.length, 0);
  await assert.rejects(run(join(root, "site/a.md")), failsWith("internal", /It broke/));
});

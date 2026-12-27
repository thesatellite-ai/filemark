import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { allCommands } from "../src/cli/commands";
import { commandHelp } from "../src/cli/help";
import { parseCommandLine, UsageError } from "../src/cli/parse";
import type { CommandContext } from "../src/main/commands/handlers";
import { editHandlers } from "../src/main/commands/edit";
import { unsavedSet } from "../src/main/edit/actions";
import { foldersContaining } from "../src/main/match";
import { AppState } from "../src/main/state";
import type { Project } from "../src/shared/contract";
import type { EditRequest } from "../src/shared/requests/edit";

void testHome;

test("every command takes --background, as the general rule says; one that never brings a window forward just goes on", () => {
  for (const spec of allCommands) {
    const words = [...spec.name.split(" "), ...(spec.args ?? []).filter((a) => !a.optional).map(() => "x.md"), "--background"];
    try {
      parseCommandLine(words);
    } catch (err) {
      assert.ok(!(err instanceof UsageError && /--background/.test(err.message)), `${spec.name}: ${(err as Error).message}`);
    }
  }
  const parsed = parseCommandLine(["file", "compare", "a.md", "b.md", "--background"]);
  assert.equal(parsed.kind, "request");
  assert.match(commandHelp(allCommands.find((s) => s.name === "file compare")!), /--background/);
});

test("file compare --diff reads without a window and asks for the differences", () => {
  const parsed = parseCommandLine(["file", "compare", "a.md", "b.md", "--diff"]);
  assert.ok(parsed.kind === "request");
  assert.equal(parsed.runs, "reads");
  assert.equal((parsed.request as { diff?: boolean }).diff, true);
  const tab = parseCommandLine(["file", "compare", "a.md", "b.md"]);
  assert.ok(tab.kind === "request" && tab.runs === "window");
});

test("file compare --diff prints the differences of two files, or of the unsaved text and the disk", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-compare-")));
  const state = new AppState(join(root, "state"));
  const site = join(root, "site");
  mkdirSync(site);
  writeFileSync(join(site, "a.md"), "# Plan\nAlice writes\nBob checks\n");
  writeFileSync(join(site, "b.md"), "# Plan\nCedar writes\nBob checks\nDone\n");
  const project = state.addProject([site], "Site");
  const ctx = {
    state,
    find: () => project,
    locate(path: string) {
      const m = foldersContaining([project], path).find((x) => x.relPath !== "")!;
      return { project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    pathOf: (p: Project, file: { folderId: string; relPath: string }) => join(p.folders.find((f) => f.id === file.folderId)!.path, file.relPath),
    windows: { isOpen: () => false, forProject: () => undefined },
  } as unknown as CommandContext;
  const run = (r: EditRequest) => (editHandlers as unknown as Record<string, (r: EditRequest, c: CommandContext) => Promise<{ diff: string; with: string | null }>>)[r.cmd]!(r, ctx);
  const two = await run({ cmd: "file.compare", path: join(site, "a.md"), with: join(site, "b.md"), diff: true });
  assert.match(two.diff, /^--- .*a\.md\n\+\+\+ .*b\.md\n@@ -1,3 \+1,4 @@\n # Plan\n-Alice writes\n\+Cedar writes\n Bob checks\n\+Done/);
  const same = await run({ cmd: "file.compare", path: join(site, "a.md"), diff: true });
  assert.equal(same.diff, "");
  assert.equal(same.with, null);
  unsavedSet(ctx, project, { path: join(site, "a.md") }, "# Plan\nAlice writes more\nBob checks\n", null);
  const unsaved = await run({ cmd: "file.compare", path: join(site, "a.md"), diff: true });
  assert.match(unsaved.diff, /\(disk\)[\s\S]*\(unsaved\)[\s\S]*-Alice writes\n\+Alice writes more/);
});

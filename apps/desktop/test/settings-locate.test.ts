import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Commands } from "../src/main/commands";
import { UserError } from "../src/main/errors";
import { settingsPath } from "../src/main/settingsFile";
import { AppState } from "../src/main/state";
import { fileId, type WindowRequest } from "../src/shared/contract";
import { SETTINGS_FILE_ADDRESS } from "../src/shared/settingsAddress";
import type { WindowManager } from "../src/main/windows";

/** Two open projects, Alice and Bob; Bob's window holds unsaved text of settings.jsonc. */
function setup(open: string[] = ["Alice", "Bob"]) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-settings-locate-")));
  const state = new AppState(home);
  const ids = new Map<string, string>();
  for (const name of ["Alice", "Bob"]) {
    const dir = join(home, name);
    mkdirSync(dir);
    ids.set(name, state.addProject([dir], name).id);
  }
  writeFileSync(settingsPath(home), "{}\n");
  const bob = ids.get("Bob")!;
  mkdirSync(join(home, "unsaved"));
  const unsaved = { file: { ...SETTINGS_FILE_ADDRESS, path: settingsPath(home), kind: "file" }, text: "{ }\n", version: null, savedAt: Date.now() };
  writeFileSync(join(home, "unsaved", `${bob}.json`), JSON.stringify({ [fileId(SETTINGS_FILE_ADDRESS)]: unsaved }));
  const asked: { project: string; request: WindowRequest }[] = [];
  const openIds = new Set(open.map((n) => ids.get(n)!));
  const windows = {
    isOpen: (id: string) => openIds.has(id),
    focused: () => undefined,
    forProject: (id: string) =>
      openIds.has(id) ? { request: async (request: WindowRequest) => (asked.push({ project: id, request }), { ok: true, data: request.ask === "edit.save" ? { saved: [], conflicts: [] } : null }) } : undefined,
  } as unknown as WindowManager;
  return { home, commands: new Commands(state, windows), asked, bob };
}

// `file unsaved` lists settings.jsonc by its path; every per-file command must take that path back.
test("file revert, save and edit take settings.jsonc's path, in the window that holds its unsaved text", async () => {
  const { home, commands, asked, bob } = setup();
  const path = settingsPath(home);
  for (const cmd of ["file.revert", "file.save", "file.edit"] as const) {
    asked.length = 0;
    const request = cmd === "file.edit" ? { cmd, path, on: true, preview: false } : { cmd, path };
    await commands.run(request as Parameters<Commands["run"]>[0]);
    assert.equal(asked.length, 1, cmd);
    assert.equal(asked[0]!.project, bob, cmd);
    assert.deepEqual((asked[0]!.request as { file: unknown }).file, SETTINGS_FILE_ADDRESS, cmd);
  }
});

test("with no project window open, settings.jsonc's path says to open one", async () => {
  const { home, commands } = setup([]);
  await assert.rejects(
    () => commands.run({ cmd: "file.revert", path: settingsPath(home) }),
    (err: unknown) => err instanceof UserError && err.code === "not_open" && /filemark project open/.test(err.message),
  );
});

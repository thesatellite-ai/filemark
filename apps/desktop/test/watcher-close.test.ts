import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FolderWatcher } from "../src/main/folderWatcher";

void testHome;

// A watcher closed while it was looking at a change started to watch again when
// that look ended. Nothing closed it a second time, so the process never ended.

const watching = (): number => process.getActiveResourcesInfo().filter((r) => /FSEvent|Timeout/.test(r)).length;

test("a watcher closed in the middle of a look does not start again", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-close-")));
  const path = join(root, "docs");
  const other = join(root, "other");
  for (const folder of [path, other]) {
    mkdirSync(folder);
    writeFileSync(join(folder, "a.md"), "# A\n");
  }
  const before = watching();
  const watcher = new FolderWatcher({ id: "f", path, label: "docs", source: { kind: "local" } }, () => {});
  await watcher.ready;
  assert.ok(watching() > before);
  // Another folder at the same path: the look at it starts watching anew.
  rmSync(path, { recursive: true });
  renameSync(other, path);
  const look = watcher.rescanNow();
  await Promise.resolve(); // the look has begun
  await Promise.resolve();
  watcher.close();
  await look;
  const after = watching();
  rmSync(root, { recursive: true });
  assert.equal(after, before);
});

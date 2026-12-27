import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { copyEntry, moveEntry, placeNewFile, writeOver } from "../src/main/edit/disk";
import { settle, useJournal } from "../src/main/edit/journal";

/**
 * Each step of a save, move or copy is cut off by killing the process right
 * there (a child runs it), then the next start settles what is left. The old
 * or the new entry must be whole, nothing half is left under the name the user
 * sees, and no hidden file of ours stays behind.
 */

type Op = "save" | "inplace" | "copy" | "move" | "case" | "new" | "across";
interface Job {
  op: Op;
  dir: string;
  journal: string;
  other?: string;
}

const OLD = "old text, longer than the new one\n".repeat(200);
const NEW = "new text\n".repeat(50);
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");

async function runJob(job: Job): Promise<void> {
  useJournal(job.journal);
  const at = (name: string) => join(job.dir, name);
  const version = () => ({ hash: sha(readFileSync(at("a.md"))), size: 0, mtimeMs: 0 });
  switch (job.op) {
    case "save":
    case "inplace":
      await writeOver(at("a.md"), version(), NEW, join(job.journal, "..", "backup", "a.md"));
      return;
    case "copy":
      return copyEntry(at("docs"), at("docs-copy"));
    case "move":
      return moveEntry(at("a.md"), at("b.md"));
    case "case":
      return moveEntry(at("a.md"), at("A.md"));
    case "new":
      return placeNewFile(at("n.md"), Buffer.from(NEW));
    case "across":
      return moveEntry(at("docs"), join(job.other!, "docs"));
  }
}

const child = process.env.FILEMARK_CUT_JOB;
if (child) {
  void runJob(JSON.parse(child) as Job).then(() => process.exit(0));
} else {
  const STEPS: Record<Op, string[]> = {
    save: ["save:copied", "save:written", "save:renamed"],
    inplace: ["inplace:kept", "inplace:written"],
    copy: ["copy:copied", "copy:claimed"],
    move: ["move:claimed"],
    case: ["case:between", "move:claimed"],
    new: ["new:written"],
    across: ["move:claimed", "across:copied", "across:claimed", "across:placed", "across:hidden"],
  };
  const otherDisk = process.env.FILEMARK_TEST_OTHER_DISK;

  function setUp(op: Op): Job {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-cut-")));
    const dir = join(root, "proj");
    mkdirSync(join(dir, "docs/sub"), { recursive: true });
    writeFileSync(join(dir, "a.md"), OLD);
    writeFileSync(join(dir, "docs/sub/c.md"), OLD);
    writeFileSync(join(dir, "docs/d.md"), "d");
    if (op === "inplace") linkSync(join(dir, "a.md"), join(root, "hard.md"));
    const other = op === "across" ? realpathSync(mkdtempSync(join(otherDisk!, "cut-"))) : undefined;
    return { op, dir, journal: join(root, "home/journal"), ...(other && { other }) };
  }

  /** Whether a.md and A.md are one name here, as on a Mac. Elsewhere such a rename is a plain move, with nothing between. */
  const oneCase = ((): boolean => {
    const dir = mkdtempSync(join(tmpdir(), "filemark-case-"));
    writeFileSync(join(dir, "a"), "");
    return existsSync(join(dir, "A"));
  })();
  const skipped = (op: Op, step: string): string | false =>
    op === "across" && !otherDisk ? "no second disk given" : step === "case:between" && !oneCase ? "this disk tells a.md and A.md apart" : false;

  const hidden = (dir: string) => readdirSync(dir).filter((n) => n.includes(".filemark-"));
  const folderWhole = (path: string) => readFileSync(join(path, "sub/c.md"), "utf8") === OLD && readFileSync(join(path, "d.md"), "utf8") === "d";

  for (const op of Object.keys(STEPS) as Op[]) {
    for (const step of STEPS[op]) {
      test(`${op} cut off at ${step}: whole old or whole new, nothing half`, { skip: skipped(op, step) }, async () => {
        const job = setUp(op);
        const run = spawnSync(process.execPath, [__filename], { env: { ...process.env, FILEMARK_CUT_JOB: JSON.stringify(job), FILEMARK_TEST_CUT: step }, encoding: "utf8" });
        assert.equal(run.signal, "SIGKILL", `the child stopped at ${step}: ${run.stderr}`);
        const cutOff = await settle(job.journal);
        const at = (name: string) => join(job.dir, name);
        assert.deepEqual(hidden(job.dir), [], "no hidden file of ours is left");
        switch (op) {
          case "save": {
            const now = readFileSync(at("a.md"), "utf8");
            assert.ok(now === OLD || now === NEW, "old or new, whole");
            assert.deepEqual(cutOff, []);
            break;
          }
          case "inplace": {
            const now = readFileSync(at("a.md"), "utf8");
            if (now === OLD || now === NEW) assert.deepEqual(cutOff, []);
            else {
              assert.equal(cutOff.length, 1, "a half write is reported");
              assert.equal(readFileSync(cutOff[0]!.backup, "utf8"), OLD, "with the old text kept");
            }
            break;
          }
          case "copy":
            assert.ok(folderWhole(at("docs")));
            assert.ok(!existsSync(at("docs-copy")) || folderWhole(at("docs-copy")), "the copy is whole or not there");
            break;
          case "move":
            assert.ok(existsSync(at("a.md")) !== existsSync(at("b.md")), "in one place");
            assert.equal(readFileSync(existsSync(at("a.md")) ? at("a.md") : at("b.md"), "utf8"), OLD);
            break;
          case "case":
            assert.deepEqual(readdirSync(job.dir).filter((n) => n.toLowerCase() === "a.md").length, 1);
            assert.equal(readFileSync(at("a.md"), "utf8"), OLD);
            break;
          case "new":
            assert.ok(!existsSync(at("n.md")) || readFileSync(at("n.md"), "utf8") === NEW);
            break;
          case "across": {
            const far = join(job.other!, "docs");
            assert.deepEqual(hidden(job.other!), []);
            assert.ok(existsSync(at("docs")) || existsSync(far), "somewhere");
            if (existsSync(far)) assert.ok(folderWhole(far), "the copy is whole");
            if (existsSync(at("docs"))) assert.ok(folderWhole(at("docs")) || existsSync(far), "the original stays until the copy is whole");
            break;
          }
        }
      });
    }
  }

  // Needs a small disk: FILEMARK_TEST_SMALL_DISK names a scratch folder on a nearly full volume.
  const small = process.env.FILEMARK_TEST_SMALL_DISK;
  test("a full disk: saves, new files and copies fail whole", { skip: !small && "no small disk given" }, async () => {
    const dir = realpathSync(mkdtempSync(join(small!, "full-")));
    const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-full-")));
    useJournal(join(root, "journal"));
    writeFileSync(join(dir, "a.md"), "small\n");
    linkSync(join(dir, "a.md"), join(dir, "hard.md"));
    writeFileSync(join(dir, "b.md"), "small b\n");
    // Fill what is left.
    const chunk = Buffer.alloc(1024 * 1024, 120);
    try {
      for (let i = 0; ; i++) writeFileSync(join(dir, `fill-${i}`), chunk);
    } catch {
      /* full */
    }
    const big = "x".repeat(4 * 1024 * 1024);
    const before = (name: string) => readFileSync(join(dir, name), "utf8");
    const version = (name: string) => ({ hash: sha(readFileSync(join(dir, name))), size: 0, mtimeMs: 0 });
    await assert.rejects(writeOver(join(dir, "b.md"), version("b.md"), big, join(root, "keep-b")));
    assert.equal(before("b.md"), "small b\n", "the file is as it was");
    await assert.rejects(writeOver(join(dir, "a.md"), version("a.md"), big, join(root, "keep-a")), /as it was/);
    assert.equal(before("a.md"), "small\n", "a hard-linked file is as it was");
    assert.equal(before("hard.md"), "small\n");
    await assert.rejects(placeNewFile(join(dir, "n.md"), Buffer.from(big)));
    assert.ok(!existsSync(join(dir, "n.md")));
    const src = join(root, "big.md");
    writeFileSync(src, big);
    await assert.rejects(copyEntry(src, join(dir, "big.md")));
    assert.ok(!existsSync(join(dir, "big.md")), "no half copy under the name");
    assert.deepEqual(readdirSync(dir).filter((n) => n.includes(".filemark-")), []);
    assert.deepEqual(await settle(join(root, "journal")), []);
    assert.ok(statSync(join(dir, "a.md")).nlink === 2);
  });
}

import { createHash, randomBytes } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { lstat, readdir, readFile, rename, rm, rmdir, unlink } from "node:fs/promises";
import { join } from "node:path";

/**
 * Before a step that can be cut off (a crash, a kill, a full disk), what to
 * tidy is written down here; the note goes once the step is done. At the next
 * start each note left is settled, so a cut-off step never leaves half a file
 * under the name the user sees: the old entry stays whole, or the new one is
 * whole, or the old text is kept and the user is told where.
 */
export type Cleanup =
  /** A hidden name of ours (a copy being made, an original being removed): goes. */
  | { remove: string }
  /** An empty stand-in that holds a name; goes while `whileExists` is still there
   *  (the move or copy into it did not happen). */
  | { claim: string; whileExists: string }
  /** An entry parked under a hidden name of ours on its way to `to`: goes on to `to` when that is free. */
  | { putBack: string; to: string }
  /** A file written in place: whole when it holds the old or the new bytes; else its old bytes are in `backup`. */
  | { inPlace: string; backup: string; oldHash: string; newHash: string };

let folder: string | null = null;

/** Where the notes live: the app's home. Unset (in pure disk tests), nothing is written down. */
export function useJournal(dir: string | null): void {
  folder = dir;
}

export interface Note {
  done(): void;
}

const NO_NOTE: Note = { done() {} };

/** Written and flushed to disk before the step starts. */
export function note(items: Cleanup[]): Note {
  if (!folder) return NO_NOTE;
  const dir = folder;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${Date.now()}-${randomBytes(4).toString("hex")}.json`);
  const temp = `${path}.tmp`;
  const fd = openSync(temp, "w");
  try {
    writeSync(fd, JSON.stringify(items));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temp, path);
  return { done: () => rmSync(path, { force: true }) };
}

/**
 * For tests of a cut-off step: FILEMARK_TEST_CUT names a step, and the process
 * is killed right there, as a crash would.
 */
export function cut(step: string): void {
  if (process.env.FILEMARK_TEST_CUT === step) process.kill(process.pid, "SIGKILL");
}

export interface CutOff {
  path: string;
  /** Where the text from before the save is kept. */
  backup: string;
}

/** At start: settles every note left, its items in order (a claim is checked before the copy it waits for goes). Answers the saves whose old text the user must be told about. */
export async function settle(dir: string): Promise<CutOff[]> {
  const left: CutOff[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return left;
  }
  for (const name of names.sort()) {
    const path = join(dir, name);
    if (!name.endsWith(".json")) {
      rmSync(path, { force: true });
      continue;
    }
    let items: Cleanup[] = [];
    try {
      items = JSON.parse(readFileSync(path, "utf8")) as Cleanup[];
    } catch {
      /* cut off while being written: its step never started */
    }
    for (const item of items) {
      const kept = await settleOne(item);
      if (kept) left.push(kept);
    }
    rmSync(path, { force: true });
  }
  return left;
}

const there = (path: string) => lstat(path).catch(() => null);

async function settleOne(item: Cleanup): Promise<CutOff | null> {
  if ("remove" in item) {
    await rm(item.remove, { recursive: true, force: true });
    return null;
  }
  if ("putBack" in item) {
    if ((await there(item.putBack)) && !(await there(item.to))) await rename(item.putBack, item.to);
    return null;
  }
  if ("claim" in item) {
    const claim = await there(item.claim);
    if (!claim || !(await there(item.whileExists))) return null;
    if (claim.isDirectory() && (await readdir(item.claim)).length === 0) await rmdir(item.claim);
    else if (claim.isFile() && claim.size === 0) await unlink(item.claim);
    return null;
  }
  if (!(await there(item.backup))) return null;
  const now = await readFile(item.inPlace).catch(() => null);
  const hash = now && createHash("sha256").update(now).digest("hex");
  if (hash === item.oldHash || hash === item.newHash) {
    await unlink(item.backup);
    return null;
  }
  return { path: item.inPlace, backup: item.backup };
}

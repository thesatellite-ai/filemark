import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, cp, lstat, mkdir, open, readdir, readFile, realpath, rename, rm, rmdir, stat, unlink } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import type { DiskVersion, TextFormat } from "../../shared/requests/edit";
import { promisify } from "node:util";
import { UserError } from "../errors";
import { cut, note } from "./journal";
import { noteOwnMove } from "./ownWrites";

/**
 * Every write to a project's files, below the path check in places.ts. Nothing
 * here replaces an entry that is already there: a name is claimed with an
 * exclusive create first, and only that claim is replaced.
 */

/** Larger text opens for reading only: the editor would be too slow. */
export const MAX_EDIT_BYTES = 20 * 1024 * 1024;

export const versionOf = (bytes: Buffer, mtimeMs: number): DiskVersion => ({
  hash: createHash("sha256").update(bytes).digest("hex"),
  size: bytes.length,
  mtimeMs,
});

const BOM = Buffer.from([0xef, 0xbb, 0xbf]);

/** The bytes as text, or why they are not text Filemark can edit. */
function readable(bytes: Buffer): { raw: string; bom: boolean } | { readOnly: string } {
  if (bytes.length > MAX_EDIT_BYTES) return { readOnly: `It is larger than ${MAX_EDIT_BYTES / 1024 / 1024} MB.` };
  const bom = bytes.subarray(0, 3).equals(BOM);
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bom ? bytes.subarray(3) : bytes);
  } catch {
    return { readOnly: "It is not UTF-8 text." };
  }
  if (raw.includes("\0")) return { readOnly: "It holds binary data." };
  return { raw, bom };
}

/** The text as the editor gets it, and how to write it back the same way. */
export function decodeText(bytes: Buffer): { text: string; format: TextFormat } | { readOnly: string } {
  const read = readable(bytes);
  if ("readOnly" in read) return read;
  const { raw, bom } = read;
  const crlf = (raw.match(/\r\n/g) ?? []).length;
  const lf = (raw.match(/\n/g) ?? []).length - crlf;
  // A CR alone ends a line for the editor too, which would write it back as the file's line ending.
  const cr = (raw.match(/\r/g) ?? []).length - crlf;
  const mixed = cr > 0 || (crlf > 0 && lf > 0);
  const eol = crlf > 0 && !mixed ? "\r\n" : "\n";
  return { text: mixed || eol === "\n" ? raw : raw.replace(/\r\n/g, "\n"), format: { bom, eol, mixed } };
}

/**
 * The text exactly as it is on disk: a BOM is its first character and every
 * line ending stays. What a review compares and puts back, byte for byte.
 */
export function exactText(bytes: Buffer): { text: string } | { readOnly: string } {
  const read = readable(bytes);
  return "readOnly" in read ? read : { text: read.bom ? `\uFEFF${read.raw}` : read.raw };
}

export function encodeText(text: string, format: TextFormat): Buffer {
  const body = Buffer.from(format.eol === "\r\n" && !format.mixed ? text.replace(/\r?\n/g, "\r\n") : text, "utf8");
  return format.bom ? Buffer.concat([BOM, body]) : body;
}

export const exists = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null)) !== null;

const isCode = (err: unknown, ...codes: string[]): boolean => err instanceof Error && codes.includes((err as NodeJS.ErrnoException).code ?? "");

/**
 * What the disk said, in words a person reads, naming the file they act on:
 * the system's own text names our hidden copy or the cp command line instead.
 */
const DISK_REFUSALS: Record<string, (name: string) => string> = {
  EACCES: (name) => `Filemark has no permission to write ${name} or its folder.`,
  EPERM: (name) => `Filemark has no permission to write ${name} or its folder.`,
  EROFS: (name) => `${name} is on a disk that can only be read.`,
  ENOSPC: (name) => `The disk is full: ${name} was not written.`,
  EDQUOT: (name) => `The disk is full for this user: ${name} was not written.`,
};

/** /bin/cp reports its reason only as text; these are the reasons it shares with the codes above. */
const CP_REASONS: [RegExp, string][] = [
  [/Permission denied/i, "EACCES"],
  [/Operation not permitted/i, "EPERM"],
  [/Read-only file system/i, "EROFS"],
  [/No space left/i, "ENOSPC"],
  [/quota/i, "EDQUOT"],
];

function refusalCode(err: unknown): string | null {
  if (!(err instanceof Error)) return null;
  const { code } = err as NodeJS.ErrnoException;
  if (typeof code === "string" && code in DISK_REFUSALS) return code;
  const stderr = (err as { stderr?: unknown }).stderr;
  if (typeof stderr === "string") return CP_REASONS.find(([pattern]) => pattern.test(stderr))?.[1] ?? null;
  return null;
}

/** A refusal of the disk as a UserError about `path`; any other error as it is. */
export function plainDiskError(err: unknown, path: string): unknown {
  const code = refusalCode(err);
  return code ? new UserError("disk", DISK_REFUSALS[code]!(basename(path))) : err;
}

/** Runs a write on `path`, its refusals said in plain words. */
async function writing<T>(path: string, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (err) {
    throw plainDiskError(err, path);
  }
}

export function taken(path: string): UserError {
  return new UserError("invalid", `${basename(path)} is already there: ${path}. Nothing was replaced.`);
}

/** Makes a new empty file; fails when anything is there, also when it appears a moment before. */
export function createFile(path: string, bytes: Buffer): Promise<void> {
  return writing(path, () => createFileRaw(path, bytes));
}

async function createFileRaw(path: string, bytes: Buffer): Promise<void> {
  let handle;
  try {
    handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o666);
  } catch (err) {
    if (isCode(err, "EEXIST")) throw taken(path);
    throw err;
  }
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (err) {
    await handle.close();
    // A file cut short by a full disk is not left behind.
    await unlink(path).catch(() => {});
    throw err;
  }
  await handle.close();
}

export async function createFolder(path: string): Promise<void> {
  try {
    await mkdir(path);
  } catch (err) {
    if (isCode(err, "EEXIST")) throw taken(path);
    throw plainDiskError(err, path);
  }
}

/** The folders on the way to `path`, made where missing. Answers the ones it made, outermost first. */
export async function makeFolders(path: string, stopAt: string): Promise<string[]> {
  const made: string[] = [];
  const missing: string[] = [];
  for (let at = path; at !== stopAt && !(await exists(at)); at = dirname(at)) missing.unshift(at);
  for (const dir of missing) {
    try {
      await mkdir(dir);
      made.push(dir);
    } catch (err) {
      if (!isCode(err, "EEXIST")) throw err;
    }
    if (!(await stat(dir)).isDirectory()) throw new UserError("invalid", `${dir} is a file, not a folder.`);
  }
  return made;
}

/** Same entry on a disk that ignores capitals: a rename that changes only capitals. */
async function sameEntry(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([lstat(a).catch(() => null), lstat(b).catch(() => null)]);
  return x !== null && y !== null && x.ino === y.ino && x.dev === y.dev;
}

/** A hidden name of ours next to `path`, for a copy being made or an original being removed. */
const hiddenNear = (path: string): string => join(dirname(path), `.${basename(path)}.filemark-${randomBytes(4).toString("hex")}`);

/** An empty stand-in at `to`, so nothing that shows up there meanwhile is replaced. */
async function claim(to: string, folder: boolean): Promise<void> {
  if (folder) await createFolder(to);
  else await createFileRaw(to, Buffer.alloc(0));
}

async function unclaim(to: string, folder: boolean): Promise<void> {
  await (folder ? rmdir(to) : unlink(to)).catch(() => {});
}

/**
 * Moves an entry to a name that must be free. The name is claimed first (an
 * empty file, or an empty folder for a folder), so a file that shows up there
 * in the meantime is never replaced: the claim fails instead. A link moves as
 * the link itself.
 */
export function moveEntry(from: string, to: string): Promise<void> {
  return writing(from, () => moveEntryRaw(from, to));
}

async function moveEntryRaw(from: string, to: string): Promise<void> {
  if (from === to) return;
  noteOwnMove(from, to);
  if (await sameEntry(from, to)) {
    // Only capitals differ on a disk that ignores them: through a free name in between.
    const between = hiddenNear(from);
    const step = note([{ putBack: between, to }]);
    await moveEntryRaw(from, between);
    cut("case:between");
    await moveEntryRaw(between, to);
    step.done();
    return;
  }
  const folder = (await lstat(from)).isDirectory();
  const step = note([{ claim: to, whileExists: from }]);
  await claim(to, folder);
  cut("move:claimed");
  try {
    await rename(from, to);
  } catch (err) {
    await unclaim(to, folder);
    step.done();
    if (!isCode(err, "EXDEV")) throw err;
    return moveAcross(from, to, folder);
  }
  step.done();
}

/**
 * To another disk: copied under a hidden name next to the target, put in
 * place whole, and only then is the original hidden and removed. Cut off at
 * any point, the original is still there or the copy is whole.
 */
async function moveAcross(from: string, to: string, folder: boolean): Promise<void> {
  const temp = hiddenNear(to);
  const old = hiddenNear(from);
  const step = note([{ claim: to, whileExists: temp }, { remove: temp }, { remove: old }]);
  try {
    await copyRaw(from, temp);
    cut("across:copied");
    await claim(to, folder);
    cut("across:claimed");
    await rename(temp, to);
  } catch (err) {
    await rm(temp, { recursive: true, force: true });
    step.done();
    throw err;
  }
  cut("across:placed");
  await rename(from, old);
  cut("across:hidden");
  await rm(old, { recursive: true, force: true });
  step.done();
}

/** Copies without care for the name: only ever into a hidden name of ours. */
async function copyRaw(from: string, to: string): Promise<void> {
  if ((await stat(from)).isDirectory()) {
    await cp(from, to, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true, preserveTimestamps: true });
  } else {
    // On the same disk a clone that takes no room.
    await copyFile(from, to, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
  }
}

/** A copy at a free name, made under a hidden name and put in place whole. A linked file is copied as its content, links inside a folder stay links. */
export function copyEntry(from: string, to: string): Promise<void> {
  return writing(to, () => copyEntryRaw(from, to));
}

async function copyEntryRaw(from: string, to: string): Promise<void> {
  const folder = (await stat(from)).isDirectory();
  const temp = hiddenNear(to);
  const step = note([{ claim: to, whileExists: temp }, { remove: temp }]);
  try {
    await copyRaw(from, temp);
    cut("copy:copied");
    await claim(to, folder);
    cut("copy:claimed");
    await rename(temp, to);
  } catch (err) {
    await rm(temp, { recursive: true, force: true });
    step.done();
    throw err;
  }
  step.done();
}

/** A new file with its bytes, which appears whole or not at all, and never replaces one. */
export function placeNewFile(path: string, bytes: Buffer): Promise<void> {
  return writing(path, () => placeNewFileRaw(path, bytes));
}

async function placeNewFileRaw(path: string, bytes: Buffer): Promise<void> {
  const temp = hiddenNear(path);
  const step = note([{ claim: path, whileExists: temp }, { remove: temp }]);
  try {
    await createFileRaw(temp, bytes);
    cut("new:written");
    await claim(path, false);
    await rename(temp, path);
  } catch (err) {
    await unlink(temp).catch(() => {});
    step.done();
    throw err;
  }
  step.done();
}

/** "notes.md" -> "notes copy.md", "notes copy 2.md", ...: the first free one. */
export async function freeCopyName(dir: string, name: string): Promise<string> {
  const ext = extname(name) && !name.startsWith(".") ? extname(name) : "";
  const stem = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n++) {
    const candidate = join(dir, `${stem} copy${n === 1 ? "" : ` ${n}`}${ext}`);
    if (!(await exists(candidate))) return candidate;
  }
}

export async function isEmptyFolder(path: string): Promise<boolean> {
  return (await readdir(path)).length === 0;
}

/**
 * Writes text over a file only when the disk still holds `expected`. A link
 * is written through to its target. The new bytes go to a file next to it
 * first, which then takes the old one's place, so a crash or a full disk never
 * leaves half a file. That copy starts as a copy of the file, so it keeps its
 * permissions and extended attributes. A file with other hard links is
 * written in place instead, to keep them; its old text is kept in `keep`
 * until the write is done.
 */
export async function writeOver(
  path: string,
  expected: DiskVersion,
  text: string,
  keep: string,
  exact = false,
): Promise<{ written: DiskVersion; old: Buffer; bytes: Buffer } | { conflict: { bytes: Buffer; version: DiskVersion } | null }> {
  const target = await realpath(path).catch(() => null);
  if (!target) return { conflict: null };
  const old = await readFile(target);
  const before = await stat(target);
  const version = versionOf(old, before.mtimeMs);
  if (version.hash !== expected.hash) return { conflict: { bytes: old, version } };
  const decoded = decodeText(old);
  if ("readOnly" in decoded) throw new UserError("not_supported", `Filemark can't save ${path}: ${decoded.readOnly}`);
  // Exact: `text` is what exactText gave, BOM and line endings included.
  const bytes = exact ? Buffer.from(text, "utf8") : encodeText(text, decoded.format);
  await writing(path, () => (before.nlink > 1 ? writeInPlace(target, old, bytes, keep) : replaceWith(target, bytes)));
  const after = await stat(target);
  return { written: versionOf(bytes, after.mtimeMs), old, bytes };
}

/**
 * The copy a save writes into. Node's copy drops extended attributes (tags,
 * "where from") on the Mac; the system's cp keeps them, with the permissions.
 */
async function copyWithAttributes(from: string, to: string): Promise<void> {
  if (process.platform !== "darwin") return copyFile(from, to, constants.COPYFILE_EXCL);
  try {
    await promisify(execFile)("/bin/cp", ["-p", "-n", from, to]);
  } catch (err) {
    // Its message is the whole command line, with our hidden name in it.
    const plain = plainDiskError(err, from);
    throw plain instanceof UserError ? plain : new UserError("internal", `Could not prepare the save of ${basename(from)}.`);
  }
  // -n says nothing when the name was taken; the temp name is random, but check.
  const [a, b] = await Promise.all([stat(from), stat(to)]);
  if (a.size !== b.size) throw new UserError("internal", `Could not prepare the save of ${basename(from)}.`);
}

async function replaceWith(target: string, bytes: Buffer): Promise<void> {
  const temp = hiddenNear(target);
  const step = note([{ remove: temp }]);
  try {
    await copyWithAttributes(target, temp);
    cut("save:copied");
    const handle = await open(temp, "r+");
    try {
      await handle.truncate(0);
      await handle.write(bytes, 0, bytes.length, 0);
      cut("save:written");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(temp, target);
    cut("save:renamed");
  } catch (err) {
    await unlink(temp).catch(() => {});
    step.done();
    throw err;
  }
  step.done();
}

/**
 * A file with other hard links keeps them: its bytes are written in place.
 * The old bytes are kept first; a write that fails puts them back, and one cut
 * off is settled at the next start.
 */
async function writeInPlace(target: string, old: Buffer, bytes: Buffer, keep: string): Promise<void> {
  await mkdir(dirname(keep), { recursive: true });
  await createFileRaw(keep, old);
  const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
  const step = note([{ inPlace: target, backup: keep, oldHash: hash(old), newHash: hash(bytes) }]);
  cut("inplace:kept");
  const handle = await open(target, "r+");
  try {
    await handle.write(bytes, 0, bytes.length, 0);
    cut("inplace:written");
    await handle.truncate(bytes.length);
    await handle.sync();
  } catch (err) {
    const plain = plainDiskError(err, target);
    const why = plain instanceof Error ? plain.message : String(plain);
    try {
      await handle.write(old, 0, old.length, 0);
      await handle.truncate(old.length);
      await handle.sync();
    } catch {
      await handle.close();
      throw new UserError(plain instanceof UserError ? plain.code : "internal", `Saving ${basename(target)} failed: ${why} Its text before the save is kept in ${keep}.`);
    }
    await handle.close();
    await unlink(keep);
    step.done();
    throw new UserError(plain instanceof UserError ? plain.code : "internal", `Saving ${basename(target)} failed: ${why} The file is as it was.`);
  }
  await handle.close();
  await unlink(keep);
  step.done();
}

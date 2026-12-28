import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { lstat, readFile, stat } from "node:fs/promises";
import { fileId, type FileAddress, type FileEntry, type Project, type ProjectFolder } from "../../shared/contract";
import type { EntryChange } from "../../shared/requests/edit";
import type { ChangedFile, ChangeKind, DecideAnswer, DecidedInfo, FileChanges, UndoneDecision } from "../../shared/requests/review";
import { type AddressMove, rekey } from "../../shared/rekey";
import type { CommandContext } from "../commands/handlers";
import { saveText, trashEntries, unsavedList } from "../edit/actions";
import { exactText, versionOf } from "../edit/disk";
import { UserError } from "../errors";
import { log } from "../log";
import { changed } from "./events";
import { piecesOf, settlePieces, stepBack, withOwnEdit } from "./pieces";
import { type Decided, looseText, nameOf, type ReviewData, type Seen } from "./store";
import { asWriter, keepsOwnBooks } from "./writer";

/**
 * Changes other programs made to a project's files. Nothing here stands
 * between a program and the disk: a file's earlier text is kept from before,
 * and what changed is worked out from the disk whenever somebody looks.
 */

export const LIMITS = {
  /**
   * A larger file is only told to have changed. Its pieces are worked out in
   * the main process at every look: measured on a busy server, a 1 MB file
   * takes 0.1 s for one changed line and 1 s for 1,000; 5 MB takes 0.25 s and
   * 1.8 s, and 10 MB 0.5 s and 2.4 s, while every window waits. Each kept text
   * also counts against projectBytes.
   */
  fileBytes: 1024 * 1024,
  /** Kept texts of one project. */
  projectBytes: 64 * 1024 * 1024,
  projectFiles: 5000,
  /** More files than this at once are one line in the lists. */
  together: 50,
  /** Many files at once are only read when all of them are not more than this. */
  togetherBytes: 20 * 1024 * 1024,
  keepMs: 30 * 24 * 60 * 60 * 1000,
  decided: 200,
  /** Decided pieces that can still be undone. */
  undo: 50,
  /** Lines of one decided piece kept to show. */
  shownLines: 40,
};
const TIDY_MS = 10 * 60 * 1000;

const dataOf = (c: CommandContext, project: Project): ReviewData => c.state.review(project.id).value;
const save = (c: CommandContext, project: Project): void => {
  if (!c.state.readOnly) c.state.review(project.id).save();
};

const splitId = (id: string): FileAddress => ({ folderId: id.slice(0, id.indexOf(":")), relPath: id.slice(id.indexOf(":") + 1) });

/** One job at a time in a project, so two looks never write over each other. */
const queues = new Map<string, Promise<unknown>>();
function queued<T>(project: Project, job: () => Promise<T>): Promise<T> {
  const next = (queues.get(project.id) ?? Promise.resolve()).then(job, job);
  queues.set(project.id, next.catch(() => {}));
  return next;
}

/** Files made in Filemark since the last look, by id, or a folder with all in it: theirs is no change. */
const mine = new Map<string, Set<string>>();
const isMine = (project: Project, id: string): boolean => [...(mine.get(project.id) ?? [])].some((m) => id === m || id.startsWith(`${m}/`));

/** A file's exact text (BOM and line endings as they are), or why there is none to compare. */
async function textAt(path: string): Promise<{ text: string; bytes: Buffer; mtimeMs: number } | { why: string } | null> {
  const s = await stat(path).catch(() => null);
  if (!s?.isFile()) return null;
  if (s.size > LIMITS.fileBytes) return { why: tooLargeToKeep(s.size) };
  const bytes = await readFile(path).catch(() => null);
  if (!bytes) return { why: "The file could not be read." };
  const decoded = exactText(bytes);
  return "readOnly" in decoded ? { why: "The file is not text, so there are no pieces to show." } : { text: decoded.text, bytes, mtimeMs: s.mtimeMs };
}

const NOT_KEPT = "Filemark has no earlier text of this file.";

const megabytes = (bytes: number): string => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;

/** Why a file's change has no pieces: its size. */
const tooLargeToKeep = (size: number): string =>
  `Filemark keeps the earlier text only of files up to ${megabytes(LIMITS.fileBytes)}, and this one is ${megabytes(size)}, so its change can't be shown in pieces or rejected.`;

/** A text in the form a file's kept text has: exact, or loose for one kept by an older Filemark. */
const formOf = (loose: boolean | undefined, text: string): string => (loose ? looseText(text) : text);

/** The kept text of a name: "" for no file, null when it is not kept. */
function kept(c: CommandContext, project: Project, name: string | null): string | null {
  return name === null ? null : name === "" ? "" : c.state.reviewTexts(project.id).read(name);
}

const wait = (s: Seen, kind: ChangeKind, since: number): void => {
  s.kind = kind;
  s.since = Math.max(s.since ?? 0, since);
};
const settled = (s: Seen): void => {
  delete s.kind;
  delete s.since;
  delete s.now;
  delete s.together;
};

/** Reads a changed file and says whether a change waits. `together`: it came with many others. */
async function examine(c: CommandContext, project: Project, id: string, path: string, since: number, together?: number): Promise<void> {
  const data = dataOf(c, project);
  const s = await stat(path).catch(() => null);
  const found = await textAt(path);
  // Taken after the reading: a save in the window may have settled it meanwhile.
  const seen = data.seen[id];
  if (!seen) return;
  if (together) seen.together = together;
  else delete seen.together;
  if (!s || !found) {
    if (seen.base === "") delete data.seen[id];
    else if (seen.kind !== "removed") {
      wait(seen, "removed", since);
      seen.size = 0;
    }
    return;
  }
  seen.size = s.size;
  seen.mtimeMs = s.mtimeMs;
  if ("text" in found) {
    if (seen.loose && nameOf(looseText(found.text)) === seen.base) {
      // The text an older Filemark kept, unchanged: kept exactly from now on.
      seen.base = c.state.reviewTexts(project.id).keep(found.text);
      delete seen.loose;
      return settled(seen);
    }
    const name = nameOf(formOf(seen.loose, found.text));
    if (name === seen.base) return settled(seen);
    seen.now = name;
  } else delete seen.now;
  wait(seen, seen.base === "" ? "added" : "changed", since);
}

/** A first look at files: their text now is the text before the next change. */
async function begin(c: CommandContext, project: Project, files: { entry: FileEntry; path: string }[]): Promise<void> {
  const data = dataOf(c, project);
  let bytes = 0;
  let count = 0;
  for (const s of Object.values(data.seen)) if (s.base) [bytes, count] = [bytes + s.size, count + 1];
  for (const { entry, path } of [...files].sort((a, b) => b.entry.mtimeMs - a.entry.mtimeMs)) {
    let base: string | null = null;
    if (entry.size <= LIMITS.fileBytes && bytes + entry.size <= LIMITS.projectBytes && count < LIMITS.projectFiles) {
      const found = await textAt(path);
      // The list was older than the disk.
      if (!found) continue;
      if ("text" in found) {
        base = c.state.reviewTexts(project.id).keep(found.text);
        bytes += entry.size;
        count++;
      }
    }
    data.seen[fileId(entry)] ??= { base, size: entry.size, mtimeMs: entry.mtimeMs };
  }
}

const folderThere = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/**
 * Compares the project's files with what is kept, and notes what changed.
 * Quick when nothing did. `disk`: also what the watcher has not reported yet,
 * for a command that comes right after an edit.
 */
export const look = (c: CommandContext, project: Project, disk = false): Promise<void> =>
  queued(project, async () => {
    await lookNow(c, project, disk);
  });

async function lookNow(c: CommandContext, project: Project, disk: boolean): Promise<void> {
  const started = Date.now();
  const made = [...(mine.get(project.id) ?? [])];
  const files = await c.files(project, disk ? "on-disk" : "as-listed");
  const data = dataOf(c, project);
  const there = new Set(project.folders.filter((f) => folderThere(f.path)).map((f) => f.id));
  const first: typeof files = [];
  const added: { id: string; path: string; ctimeMs: number }[] = [];
  const touched: { id: string; path: string; entry: FileEntry }[] = [];
  const gone: { id: string }[] = [];
  const listed = new Set<string>();
  for (const f of files) {
    const id = fileId(f.entry);
    listed.add(id);
    const s = data.seen[id];
    const lastLook = data.folders[f.entry.folderId];
    if (s) {
      if (s.kind === "removed" || s.size !== f.entry.size || s.mtimeMs !== f.entry.mtimeMs) touched.push({ id, ...f });
    } else if (lastLook === undefined || isMine(project, id)) first.push(f);
    else {
      // Listed for the first time, but older than the last look: another
      // setting shows it now, nobody made it.
      const ctimeMs = (await lstat(f.path).catch(() => null))?.ctimeMs ?? 0;
      if (ctimeMs > lastLook) added.push({ id, path: f.path, ctimeMs });
      else first.push(f);
    }
  }
  for (const [id, s] of Object.entries(data.seen)) {
    if (listed.has(id) || s.kind === "removed") continue;
    const at = splitId(id);
    if (!there.has(at.folderId)) continue;
    const path = c.pathOf(project, at);
    // Not listed is not gone: "show all files" may have been turned off.
    if (path && !(await lstat(path).catch(() => null))) gone.push({ id });
  }

  const moved = touched.length + added.length + gone.length;
  if (moved > LIMITS.together) {
    const { seen } = dataOf(c, project);
    for (const t of touched) {
      const s = seen[t.id];
      if (!s) continue;
      s.size = t.entry.size;
      s.mtimeMs = t.entry.mtimeMs;
      wait(s, s.base === "" ? "added" : "changed", Math.min(started, t.entry.mtimeMs));
      s.together = started;
    }
    for (const a of added) seen[a.id] = { base: "", size: 0, mtimeMs: 0, kind: "added", since: Math.min(started, a.ctimeMs), together: started };
    for (const { id } of gone) goneNow(dataOf(c, project), id, started);
    const all = files.filter((f) => seen[fileId(f.entry)]?.together === started);
    // The sizes of new files come from the list.
    for (const f of all) Object.assign(seen[fileId(f.entry)]!, { size: f.entry.size, mtimeMs: f.entry.mtimeMs });
    // A switch to another branch and back leaves the same texts: then nothing changed.
    if (all.reduce((sum, f) => sum + f.entry.size, 0) <= LIMITS.togetherBytes) for (const f of all) await examine(c, project, fileId(f.entry), f.path, 0, started);
  } else {
    await followMoves(c, project, gone, added);
    for (const { id } of gone) goneNow(dataOf(c, project), id);
    for (const a of added) {
      dataOf(c, project).seen[a.id] ??= { base: "", size: 0, mtimeMs: 0 };
      await examine(c, project, a.id, a.path, Math.min(started, a.ctimeMs));
    }
    for (const t of touched) await examine(c, project, t.id, t.path, Math.min(started, t.entry.mtimeMs));
  }
  const now = dataOf(c, project);
  await begin(c, project, first);
  const newFolder = [...there].some((id) => now.folders[id] === undefined);
  for (const id of there) now.folders[id] = started;
  for (const id of made) mine.get(project.id)?.delete(id);
  if (moved || first.length || newFolder) save(c, project);
  if (moved) changed(project.id);
  await tidy(c, project);
}

function goneNow(data: ReviewData, id: string, together?: number): void {
  const s = data.seen[id];
  if (!s) return;
  // Came and went without anybody looking.
  if (s.base === "") return void delete data.seen[id];
  wait(s, "removed", Date.now());
  s.size = 0;
  if (together) s.together = together;
}

/** A file that went and one that came with the same text is a rename: what is kept goes with it. */
async function followMoves(c: CommandContext, project: Project, gone: { id: string }[], added: { id: string; path: string }[]): Promise<void> {
  if (!gone.length || !added.length) return;
  const moves: AddressMove[] = [];
  for (const a of [...added]) {
    const found = await textAt(a.path);
    if (!found || !("text" in found) || found.text.trim() === "") continue;
    const seen = dataOf(c, project).seen;
    const from = gone.findIndex(({ id }) => (seen[id]?.now ?? seen[id]?.base) === nameOf(formOf(seen[id]?.loose, found.text)));
    if (from < 0) continue;
    const [old] = gone.splice(from, 1);
    added.splice(added.indexOf(a), 1);
    moves.push({ from: splitId(old!.id), to: splitId(a.id), folder: false });
    const s = await stat(a.path).catch(() => null);
    if (s) Object.assign(seen[old!.id]!, { size: s.size, mtimeMs: s.mtimeMs });
  }
  if (moves.length) movedFiles(c, project, moves);
}

const tidied = new Map<string, number>();

/** Forgets what is old or too much, then the texts nothing needs any more. */
async function tidy(c: CommandContext, project: Project, now = Date.now()): Promise<void> {
  if (c.state.readOnly || now - (tidied.get(project.id) ?? 0) < TIDY_MS) return;
  tidied.set(project.id, now);
  const data = dataOf(c, project);
  const old = now - LIMITS.keepMs;
  for (const [id, s] of Object.entries(data.seen)) {
    if (!s.kind || (s.since ?? 0) > old) continue;
    if (s.kind === "removed") delete data.seen[id];
    else await acceptNow(c, project, id);
  }
  data.decided = data.decided.filter((d) => d.at > old).slice(-LIMITS.decided);
  for (const d of data.decided.slice(0, -LIMITS.undo)) d.from = d.to = null;
  data.requests = data.requests.filter((r) => r.state === "open" || (r.doneAt ?? r.at) > old);
  for (const [id, at] of Object.entries(data.cleared)) if (at < old) delete data.cleared[id];
  for (const [id, notes] of Object.entries(data.notes)) {
    const at = splitId(id);
    const folder = project.folders.find((f) => f.id === at.folderId);
    const path = c.pathOf(project, at);
    const left = !folder || (folderThere(folder.path) && (!path || !statSync(path, { throwIfNoEntry: false })));
    if (!notes.length || (left && notes.every((n) => n.at < old))) delete data.notes[id];
  }
  let bytes = Object.values(data.seen).reduce((sum, s) => sum + (s.base ? s.size : 0), 0);
  if (bytes > LIMITS.projectBytes) {
    for (const s of Object.values(data.seen).sort((a, b) => a.mtimeMs - b.mtimeMs)) {
      if (bytes <= LIMITS.projectBytes) break;
      if (!s.base) continue;
      s.base = null;
      bytes -= s.size;
    }
  }
  save(c, project);
  sweep(c, project);
}

function sweep(c: CommandContext, project: Project): void {
  const data = dataOf(c, project);
  const used = new Set<string>();
  for (const s of Object.values(data.seen)) if (s.base) used.add(s.base);
  for (const d of data.decided) for (const name of [d.from, d.to]) if (name) used.add(name);
  c.state.reviewTexts(project.id).sweep(used);
}

/** The text on disk becomes the text before the next change. */
async function acceptNow(c: CommandContext, project: Project, id: string): Promise<void> {
  const path = c.pathOf(project, splitId(id));
  const found = path ? await textAt(path) : null;
  const s = dataOf(c, project).seen[id];
  if (!s) return;
  if (!found) return void delete dataOf(c, project).seen[id];
  s.base = "text" in found ? c.state.reviewTexts(project.id).keep(found.text) : null;
  delete s.loose;
  settled(s);
}

// ---- what Filemark itself does to files ----

/** Before and after a save in a window, as exact texts: the user's own edit is no change to look at. */
export function savedHere(c: CommandContext, project: Project, address: FileAddress, was: string | null, text: string, size: number, mtimeMs: number): void {
  if (keepsOwnBooks()) return;
  const data = dataOf(c, project);
  const s = data.seen[fileId(address)];
  if (!s) return;
  const base = kept(c, project, s.base);
  const texts = c.state.reviewTexts(project.id);
  const fits = Buffer.byteLength(text) <= LIMITS.fileBytes;
  s.size = size;
  s.mtimeMs = mtimeMs;
  // A new file from outside stays new; one without an earlier text has one from now on.
  const loose = s.loose === true && fits && base !== null && was !== null;
  if (s.base !== "") s.base = !fits ? null : base === null || was === null ? texts.keep(text) : texts.keep(withOwnEdit(base, formOf(loose, was), formOf(loose, text)));
  if (!loose) delete s.loose;
  const now = nameOf(formOf(loose, text));
  if (s.base === null || s.base === now) settled(s);
  else {
    // Also when nobody had looked yet: the save went over an edit from outside.
    if (!s.kind) wait(s, "changed", Date.now());
    s.now = now;
  }
  save(c, project);
  changed(project.id);
}

/**
 * Runs a step that brings files from elsewhere, for the folders that show
 * them: nobody edited those, so their new text is the text before the next
 * change. `write` gives the paths it wrote, or "all". Other looks wait for it,
 * so none sees the files half way.
 */
export async function withoutNotice(c: CommandContext, uses: readonly { project: Project; folder: ProjectFolder }[], write: () => Promise<string[] | "all">): Promise<void> {
  // Always in the same order, so two of these never wait for each other.
  const projects = [...new Map(uses.map((u) => [u.project.id, u.project])).values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  const run = async (left: Project[]): Promise<void> => {
    const [first, ...rest] = left;
    if (first) return queued(first, () => run(rest));
    const wrote = await write();
    if (wrote !== "all" && !wrote.length) return;
    for (const project of projects) {
      const folders = uses.filter((u) => u.project.id === project.id).map((u) => u.folder);
      // The files are there; a list that is wrong for a while is no reason to fail.
      await broughtIn(c, project, folders, wrote).catch((err: unknown) => log("error", `Could not note the new files of ${project.name}`, err));
    }
  };
  await run(projects);
}

async function broughtIn(c: CommandContext, project: Project, folders: ProjectFolder[], wrote: string[] | "all"): Promise<void> {
  // A folder nobody looked at yet starts with what is there at the first look.
  const known = folders.filter((f) => dataOf(c, project).folders[f.id] !== undefined);
  if (!known.length) return;
  if (wrote === "all") {
    const data = dataOf(c, project);
    for (const f of known) {
      delete data.folders[f.id];
      for (const id of Object.keys(data.seen)) if (splitId(id).folderId === f.id) delete data.seen[id];
    }
  } else {
    const listed = new Map((await c.files(project)).map((f) => [fileId(f.entry), f]));
    const fresh: { entry: FileEntry; path: string }[] = [];
    const { seen } = dataOf(c, project);
    for (const folder of known) {
      for (const path of wrote) {
        if (!path.startsWith(`${folder.path}/`)) continue;
        const id = fileId({ folderId: folder.id, relPath: path.slice(folder.path.length + 1) });
        delete seen[id];
        const file = listed.get(id);
        if (file) fresh.push(file);
      }
    }
    await begin(c, project, fresh);
  }
  save(c, project);
  changed(project.id);
}

export function movedFiles(c: CommandContext, project: Project, moves: AddressMove[]): void {
  const file = c.state.review(project.id);
  file.value = rekey(file.value, moves);
  save(c, project);
  changed(project.id);
}

/** Files made, copied or put in the Trash in a window, in this project's addresses. */
export function changedHere(c: CommandContext, project: Project, changes: readonly EntryChange[]): void {
  if (keepsOwnBooks()) return;
  const data = dataOf(c, project);
  for (const ch of changes) {
    if (ch.op === "created" || ch.op === "copied") mine.set(project.id, (mine.get(project.id) ?? new Set()).add(fileId(ch.to)));
    if (ch.op !== "trashed") continue;
    const from = fileId(ch.from);
    for (const id of Object.keys(data.seen)) if (id === from || id.startsWith(`${from}/`)) delete data.seen[id];
  }
  save(c, project);
  changed(project.id);
}

// ---- looking and deciding ----

const waiting = (data: ReviewData): [string, Seen & { kind: ChangeKind }][] =>
  Object.entries(data.seen).filter((e): e is [string, Seen & { kind: ChangeKind }] => e[1].kind !== undefined);

/** Changes that wait, newest first, as last looked at. */
export function changedFiles(c: CommandContext, project: Project): ChangedFile[] {
  return waiting(dataOf(c, project))
    .map(([id, s]) => describeChange(c, project, id, s))
    .sort((a, b) => b.at.localeCompare(a.at) || a.path.localeCompare(b.path));
}

function describeChange(c: CommandContext, project: Project, id: string, s: Seen & { kind: ChangeKind }): ChangedFile {
  const file = splitId(id);
  return { path: c.pathOf(project, file) ?? file.relPath, file, project: project.name, kind: s.kind, at: new Date(s.since ?? s.mtimeMs).toISOString(), together: s.together ?? null };
}

export function decidedOf(c: CommandContext, project: Project, id?: string): DecidedInfo[] {
  return dataOf(c, project)
    .decided.filter((d) => id === undefined || d.file === id)
    .map((d) => ({ id: d.id, action: d.action, path: c.pathOf(project, splitId(d.file)) ?? d.file, at: new Date(d.at).toISOString(), undone: d.undone === true, canUndo: !d.undone && d.from !== null && d.to !== null, pieces: d.pieces }))
    .reverse();
}

interface Sides {
  seen: Seen & { kind: ChangeKind };
  /** null: not kept. */
  before: string | null;
  /** null: the file is not there, or not text (`why`). `text` is in the form of `before`, `exact` as on disk. */
  now: { text: string; exact: string; bytes: Buffer; mtimeMs: number } | null;
  why: string | null;
}

/** Both texts of a waiting change, read now. Null when nothing waits. */
async function sidesOf(c: CommandContext, project: Project, id: string): Promise<Sides | null> {
  const path = c.pathOf(project, splitId(id));
  if (!path || !dataOf(c, project).seen[id]?.kind) return null;
  const { since, together } = dataOf(c, project).seen[id]!;
  await examine(c, project, id, path, since ?? 0, together);
  const seen = dataOf(c, project).seen[id];
  if (!seen?.kind) return null;
  const found = await textAt(path);
  const before = kept(c, project, seen.base);
  const now = found && "text" in found ? { ...found, text: formOf(seen.loose, found.text), exact: found.text } : null;
  return { seen: seen as Sides["seen"], before, now, why: found && "why" in found ? found.why : before === null ? NOT_KEPT : null };
}

/** One file's waiting change with its pieces, or null when nothing waits. */
export const changesOf = (c: CommandContext, project: Project, address: FileAddress): Promise<FileChanges | null> =>
  queued(project, async () => {
    const id = fileId(address);
    const sides = await sidesOf(c, project, id);
    const decided = decidedOf(c, project, id);
    if (!sides) return null;
    save(c, project);
    return { ...describeChange(c, project, id, sides.seen), pieces: sides.why ? null : piecesOf(sides.before ?? "", sides.now?.text ?? ""), why: sides.why, decided };
  });

/** How many pieces wait in a file; for the bar above the document. */
export async function changeCount(c: CommandContext, project: Project, address: FileAddress): Promise<{ kind: ChangeKind; count: number | null } | null> {
  const found = await changesOf(c, project, address);
  return found && { kind: found.kind, count: found.pieces?.length ?? null };
}

const cutLines = (lines: string[]): string[] => (lines.length > LIMITS.shownLines ? [...lines.slice(0, LIMITS.shownLines), `… ${lines.length - LIMITS.shownLines} more lines`] : lines);

/** A save, a program and a reject can meet on one file; the reject then starts again on the new text. */
const TRIES = 3;

export function decide(c: CommandContext, project: Project, address: FileAddress, action: "accept" | "reject", pieces: readonly string[]): Promise<DecideAnswer> {
  return queued(project, async () => {
    for (let i = 1; ; i++) {
      const answer = await decideOnce(c, project, address, action, pieces);
      if (answer) return answer;
      if (i === TRIES) throw new UserError("invalid", "The file keeps changing, so nothing was put back. Try again.");
    }
  });
}

/** Null: the disk changed under it and nothing was written. */
async function decideOnce(c: CommandContext, project: Project, address: FileAddress, action: "accept" | "reject", ids: readonly string[]): Promise<DecideAnswer | null> {
  const id = fileId(address);
  const path = c.pathOf(project, address) ?? address.relPath;
  const sides = await sidesOf(c, project, id);
  const done = action === "accept" ? "accepted" : "rejected";
  if (!sides) {
    save(c, project);
    changed(project.id);
    if (!ids.length) return { path, action: done, done: 0, missing: [], left: 0, id: null };
    throw new UserError("not_found", `${path} has no waiting changes, so this piece is not there any more. Nothing was changed.`);
  }
  const { seen, before, now, why } = sides;
  const texts = c.state.reviewTexts(project.id);
  if (why) {
    if (action === "reject") throw new UserError("not_supported", `${path} can't be put back. ${why}`);
    if (ids.length) throw new UserError("invalid", `${path} has no pieces to choose from. ${why} Accept the whole file.`);
    await acceptNow(c, project, id);
    save(c, project);
    changed(project.id);
    return { path, action: done, done: 1, missing: [], left: 0, id: null };
  }
  const taken = settlePieces(before!, now?.text ?? "", ids, action);
  if (!taken.done.length && ids.length) {
    throw new UserError("not_found", `${taken.missing.length === 1 ? "This piece is" : "These pieces are"} not in ${path} any more: the file changed again since. Nothing was written. Look at its changes again: filemark changes show`);
  }
  const left = piecesOf(before!, now?.text ?? "").length - taken.done.length;
  const whole = left === 0;
  let from: string;
  let to: string;
  const loose = seen.loose;
  if (action === "accept") {
    from = seen.base!;
    to = whole ? (now ? texts.keep(now.text) : "") : texts.keep(taken.text);
    if (to === "") delete dataOf(c, project).seen[id];
    else {
      seen.base = to;
      if (whole) settled(seen);
      // All taken: the text now is the kept one, and it is kept exactly from now on.
      if (whole && now && loose) {
        seen.base = texts.keep(now.exact);
        delete seen.loose;
      }
    }
  } else {
    if (unsavedList(c, project).some((u) => fileId(u.file) === id)) {
      throw new UserError("invalid", `The window has unsaved text for ${path}. Save it or undo it first, then reject. Nothing was written.`);
    }
    from = now ? texts.keep(now.text) : "";
    to = whole ? seen.base! : texts.keep(taken.text);
    // "" is both an empty file and no file; the name of the text before tells them apart.
    // A loose text has lost its line endings: it is written in the file's own, as before version 2.
    if (!(await write(c, project, address, to === "" ? null : taken.text, now && versionOf(now.bytes, now.mtimeMs), !loose))) return null;
    const data = dataOf(c, project);
    if (to === "") delete data.seen[id];
    else await examine(c, project, id, path, seen.since ?? 0);
  }
  const entry: Decided = {
    id: randomBytes(4).toString("hex"),
    action: done,
    file: id,
    at: Date.now(),
    from,
    to,
    pieces: taken.done.map((p) => ({ line: p.line, before: cutLines(p.before), after: cutLines(p.after) })),
  };
  if (loose) entry.loose = true;
  const data = dataOf(c, project);
  data.decided = [...data.decided, entry].slice(-LIMITS.decided);
  save(c, project);
  changed(project.id);
  return { path, action: done, done: taken.done.length, missing: taken.missing, left, id: entry.id };
}

/** Puts a text on disk (null: the file goes to the Trash), only over the version given. False when that is not there. */
function write(c: CommandContext, project: Project, address: FileAddress, text: string | null, version: ReturnType<typeof versionOf> | null, exact: boolean): Promise<boolean> {
  return asWriter("settling", async () => {
    if (text !== null) return (await saveText(c, project, address, text, version, exact)).kind === "saved";
    const path = c.pathOf(project, address);
    const now = path ? await textAt(path) : null;
    if (!now || !("text" in now) || versionOf(now.bytes, now.mtimeMs).hash !== version?.hash) return false;
    await trashEntries(c, project, [address], false);
    return true;
  });
}

/** Takes back an accept or a reject: the last one, or the one named. */
export function undoDecided(c: CommandContext, project: Project, id: string | null): Promise<UndoneDecision> {
  return queued(project, async () => {
    const data = dataOf(c, project);
    const entry = id === null ? [...data.decided].reverse().find((d) => !d.undone) : data.decided.find((d) => d.id === id);
    if (!entry) throw new UserError("not_found", id === null ? `Nothing to undo in "${project.name}".` : `No accept or reject has the id ${id}.`);
    const address = splitId(entry.file);
    const path = c.pathOf(project, address) ?? address.relPath;
    if (entry.undone) throw new UserError("invalid", `This was undone already: ${path}`);
    const from = kept(c, project, entry.from);
    const to = kept(c, project, entry.to);
    if (from === null || to === null) throw new UserError("invalid", `This is too old to undo: ${path}`);
    const cant = (): never => {
      throw new UserError("invalid", `Can't undo this: ${path} changed at the same place since. Nothing was written.`);
    };
    const texts = c.state.reviewTexts(project.id);
    if (entry.action === "accepted") {
      const seen: Seen = data.seen[entry.file] ?? { base: "", size: 0, mtimeMs: 0 };
      const gone = data.seen[entry.file] === undefined;
      const baseNow = kept(c, project, seen.base);
      // An accept of a loose text keeps the text exactly; it is still the same text.
      const same = seen.base === entry.to || (entry.loose === true && !seen.loose && baseNow !== null && nameOf(looseText(baseNow)) === entry.to);
      if (!same && !gone && entry.from !== "" && entry.loose !== seen.loose) cant();
      const base = same || gone ? entry.from! : entry.from === "" ? "" : texts.keep(stepBack(baseNow ?? cant(), from, to) ?? cant());
      data.seen[entry.file] = { ...seen, base };
      if (entry.loose && base !== "") data.seen[entry.file]!.loose = true;
      else delete data.seen[entry.file]!.loose;
      await examine(c, project, entry.file, path, Date.now());
    } else {
      if (unsavedList(c, project).some((u) => fileId(u.file) === entry.file)) throw new UserError("invalid", `The window has unsaved text for ${path}. Save it or undo it first. Nothing was written.`);
      const found = await textAt(path);
      const now = found && "text" in found ? { ...found, text: formOf(entry.loose, found.text) } : null;
      if ((entry.to === "") !== (now === null)) cant();
      const text = entry.from === "" ? (now!.text === to ? null : cant()) : now ? (stepBack(now.text, from, to) ?? cant()) : from;
      if (!(await write(c, project, address, text, now && versionOf(now.bytes, now.mtimeMs), !entry.loose))) cant();
      data.seen[entry.file] ??= { base: "", size: 0, mtimeMs: 0 };
      await examine(c, project, entry.file, path, Date.now());
    }
    entry.undone = true;
    save(c, project);
    changed(project.id);
    const now = data.seen[entry.file]?.kind;
    return { path, action: entry.action, id: entry.id, pieces: entry.pieces.length, file: entry.action === "accepted" ? "unchanged" : entry.from === "" ? "trashed" : "written", waiting: now !== undefined };
  });
}

/** Marks every waiting change of a project as seen, or puts each back; one that can't be is named. */
export async function decideAll(c: CommandContext, project: Project, action: "accept" | "reject"): Promise<{ files: DecideAnswer[]; failed: { path: string; why: string }[] }> {
  const files: DecideAnswer[] = [];
  const failed: { path: string; why: string }[] = [];
  for (const f of changedFiles(c, project)) {
    try {
      const answer = await decide(c, project, f.file, action, []);
      if (answer.done) files.push(answer);
    } catch (err) {
      if (!(err instanceof UserError)) log("error", `Could not ${action} ${f.path}`, err);
      failed.push({ path: f.path, why: err instanceof Error ? err.message : String(err) });
    }
  }
  return { files, failed };
}

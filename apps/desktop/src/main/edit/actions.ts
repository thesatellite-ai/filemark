import { createHash, randomBytes } from "node:crypto";
import { lstatSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { lstat, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileId, type FileAddress, type Project, type ProjectFolder } from "../../shared/contract";
import { holds } from "../../shared/onlyFiles";
import { rekey, rekeyText, type AddressMove } from "../../shared/rekey";
import type { LinkFix, LinkFileUpdate, LinksUpdate } from "../../shared/requests/links";
import type { DiskVersion, EditResult, EntryChange, EntryKind, EntryPlace, EntryRef, SaveAnswer, TextForEdit, UnsavedText } from "../../shared/requests/edit";
import { KEPT_FOLDERS_KEY, READ_KEY } from "../../shared/shelfKeys";
import { isReadState } from "../../shared/unread";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { changedHere, movedFiles, savedHere } from "../review/changes";
import { writtenBy } from "../review/writer";
import { shownAs } from "../files";
import { realPath } from "../match";
import { headless, moveToTrash } from "../screen";
import { StateFile } from "../stateFile";
import { copyEntry, createFolder, decodeText, encodeText, exactText, exists, freeCopyName, isEmptyFolder, makeFolders, moveEntry, placeNewFile, taken, versionOf, writeOver } from "./disk";
import { noteOwnMove, noteOwnWrite } from "./ownWrites";
import { showsAll } from "./view";
import { checkName, child, entryOf, type Place, placeOf, requireEntry } from "./places";

/**
 * What Filemark does to files, for windows and the command line alike: each
 * change is made on disk, then everything kept about the files follows it
 * (tabs, stars, notes, read marks, unsaved text) in every project that has
 * them, open or closed, and open windows are told.
 */

/** One step back, as data: an undo is made of moves back, trashing what was made, bringing back what was deleted and putting back changed links. */
interface UndoStep {
  label: string;
  /** Paths, newest change last. */
  moves: { from: string; to: string }[];
  made: Made[];
  /** After an undo: where what was made waits for a redo, in the app's home. */
  held?: { path: string; at: string }[];
  /** A delete: what went to the Trash, and how it was then. */
  trashed?: Trashed[];
  /** After the undo of a delete: what a redo puts in the Trash again. */
  again?: Made[];
  /** Documents whose links followed the rename or move: their text before and after. */
  links?: LinkEdit[];
}

/** One document's links changed by a rename or move: `was` is put back only while the text is still `now`. */
interface LinkEdit {
  path: string;
  project: string;
  was: string;
  now: string;
  fixes: LinkFix[];
}

interface Trashed extends Made {
  /** Where it went: a path in the test Trash, or "the Trash". */
  trash: string;
  ino: number;
  dev: number;
}

/** Something made here, and how it was then: undo takes back only what nobody has changed since. */
interface Made {
  path: string;
  print: string;
}

const UNDO_KEPT = 50;
/** In the app's home: what an undo took back, until a redo or the next change. */
const UNDONE = "undone";
const undoStacks = new Map<string, UndoStep[]>();
const redoStacks = new Map<string, UndoStep[]>();

const labelOf = (stacks: Map<string, UndoStep[]>, word: string, projectId: string): string | null => {
  const top = stacks.get(projectId)?.at(-1);
  return top ? `${word} ${top.label}` : null;
};

const labels = (projectId: string | null) =>
  projectId ? { undo: labelOf(undoStacks, "Undo", projectId), redo: labelOf(redoStacks, "Redo", projectId) } : { undo: null, redo: null };

function push(stacks: Map<string, UndoStep[]>, projectId: string, step: UndoStep): void {
  const stack = stacks.get(projectId) ?? [];
  stack.push(step);
  if (stack.length > UNDO_KEPT) stack.shift();
  stacks.set(projectId, stack);
}

/** A new change: what waits for a redo can't come back any more, so it goes to the Trash. */
async function remember(project: Project, step: UndoStep): Promise<void> {
  push(undoStacks, project.id, step);
  for (const gone of redoStacks.get(project.id) ?? []) {
    for (const { at } of gone.held ?? []) if (await exists(at)) await moveToTrash(at).catch(() => {});
  }
  redoStacks.delete(project.id);
}

/** What is at a path and below it, as one text that differs when any of it changed. Finder's own notes don't count. */
async function printOf(path: string): Promise<string> {
  const s = await lstat(path);
  if (!s.isDirectory()) return `${s.ino} ${s.size} ${s.mtimeMs}`;
  const names = (await readdir(path)).filter((n) => n !== ".DS_Store").sort();
  const parts: string[] = [];
  for (const name of names) parts.push(`${name}\0${await printOf(join(path, name))}`);
  return createHash("sha256").update(parts.join("\n")).digest("hex");
}

const madeNow = (paths: string[]): Promise<Made[]> => Promise.all(paths.map(async (path) => ({ path, print: await printOf(path) })));

/**
 * At start: what an undo took back before the app ended. A redo can't bring it
 * back any more, so it goes to the Trash, where it can be found.
 */
export async function clearUndone(home: string): Promise<void> {
  const dir = join(home, UNDONE);
  for (const stamp of await readdir(dir).catch(() => [])) {
    let left = false;
    for (const i of await readdir(join(dir, stamp)).catch(() => [])) {
      for (const name of await readdir(join(dir, stamp, i)).catch(() => [])) {
        await moveToTrash(join(dir, stamp, i, name)).catch(() => (left = true));
      }
    }
    if (!left) await rm(join(dir, stamp), { recursive: true, force: true });
  }
}

/** Does each in turn until one fails; answers the error, so what was done before it still counts. */
async function each<T>(items: readonly T[], act: (item: T) => Promise<void>): Promise<{ error: unknown } | null> {
  for (const item of items) {
    try {
      await act(item);
    } catch (error) {
      return { error };
    }
  }
  return null;
}

/** After a failure half way: says how many were done, when any were. */
function stopped(failure: { error: unknown }, done: number, all: number, did: string): Error {
  const { error } = failure;
  if (done === 0) return error as Error;
  const why = error instanceof Error ? error.message : String(error);
  return new UserError(error instanceof UserError ? error.code : "invalid", `${done} of ${all} ${did}, then it stopped: ${why}`);
}

/** Every place across projects that is at this path: a file can be in two projects. */
function addressesOf(c: CommandContext, path: string): { project: Project; address: FileAddress }[] {
  const out: { project: Project; address: FileAddress }[] = [];
  for (const project of c.state.projects) {
    let best: { folderId: string; rel: string; depth: number } | null = null;
    for (const folder of project.folders) {
      const rel = relative(folder.path, path);
      if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep) || !holds(folder, rel)) continue;
      if (!best || folder.path.length > best.depth) best = { folderId: folder.id, rel: rel.split(sep).join("/"), depth: folder.path.length };
    }
    if (best) out.push({ project, address: { folderId: best.folderId, relPath: best.rel } });
  }
  return out;
}

const unsavedFiles = new Map<string, StateFile<Record<string, UnsavedText>>>();

function unsavedOf(c: CommandContext, projectId: string): StateFile<Record<string, UnsavedText>> {
  let file = unsavedFiles.get(projectId);
  if (!file) {
    const parse = (raw: unknown) => (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, UnsavedText>) : null);
    file = new StateFile(join(c.state.home, "unsaved", `${projectId}.json`), {}, parse);
    unsavedFiles.set(projectId, file);
  }
  return file;
}

/**
 * After a change on disk: what each project keeps is moved to the new
 * addresses, the change is remembered for undo, and open windows hear of it
 * in their own addresses.
 */
async function finish(c: CommandContext, acting: Project | null, changes: EntryChange[], step: UndoStep | null): Promise<EditResult> {
  if (acting && step) await remember(acting, step);
  const listed = listNew(c, changes);
  const projects = new Set<Project>();
  for (const change of changes) {
    for (const place of [change.op === "created" ? null : change.from, change.op === "trashed" ? null : change.to]) {
      if (place) for (const { project } of addressesOf(c, place.path)) projects.add(project);
    }
  }
  for (const project of projects) {
    const local = changes.flatMap((ch) => inProject(c, project, ch));
    const moves: AddressMove[] = local.flatMap((ch) => (ch.op === "moved" ? [{ from: ch.from, to: ch.to, folder: ch.to.kind === "folder" }] : []));
    if (moves.length) moveKept(c, project, moves);
    changedHere(c, project, local);
    const made = local.flatMap((ch) => (ch.op !== "trashed" && ch.to.kind === "folder" ? [fileId(ch.to)] : []));
    if (made.length) keepFolders(c, project, made);
    const win = c.windows.forProject(project.id);
    if (win) {
      win.send({ type: "files-edited", result: { changes: local, ...labels(project.id) } });
      // Sooner than the system's report, so the tree shows the change at once.
      for (const folderId of new Set(local.flatMap((ch) => [ch.op === "created" ? null : ch.from.folderId, ch.op === "trashed" ? null : ch.to.folderId]))) {
        if (folderId) void win.watchers.get(folderId)?.recheck();
      }
    }
  }
  dropOldNames(c, changes);
  for (const project of listed) await c.windows.projectChanged(project);
  return { changes, ...labels(acting?.id ?? null) };
}

/** Everything a project keeps under these addresses goes to the new ones. */
function moveKept(c: CommandContext, project: Project, moves: AddressMove[]): void {
  const session = c.state.session(project.id);
  session.value = rekey(session.value, moves);
  session.save();
  const shelf = c.state.shelf(project.id);
  shelf.value = rekey(shelf.value, moves);
  shelf.save();
  const unsaved = unsavedOf(c, project.id);
  unsaved.value = rekey(unsaved.value, moves);
  unsaved.saveNow();
  movedFiles(c, project, moves);
}

/** Unsaved text or anything else kept under both addresses: moving one onto the
 *  other would lose what the other has. Stars and read marks are no loss. */
function bothKept(c: CommandContext, project: Project, move: AddressMove): boolean {
  const unsaved = unsavedOf(c, project.id).value;
  const shelf = c.state.shelf(project.id).value;
  const filled = (key: string): boolean => {
    const value = shelf[key];
    return Array.isArray(value) ? value.length > 0 : typeof value === "object" && value !== null ? Object.keys(value).length > 0 : value !== undefined && value !== null;
  };
  const clash = (value: object, isFilled: (key: string) => boolean): boolean =>
    Object.keys(value).some((key) => {
      const now = rekeyText(key, [move]);
      return now !== key && isFilled(key) && isFilled(now);
    });
  const { notes } = c.state.review(project.id).value;
  return clash(unsaved, (key) => !!unsaved[key]) || clash(shelf, filled) || clash(notes, (key) => !!notes[key]?.length);
}

/**
 * A file that was added by itself and that a whole folder of the project now
 * shows too would be listed twice. It leaves its own entry, and what is kept
 * about it (tabs, groups, unsaved text, notes) goes on at the folder's address.
 * One the folder does not show stays. A folder made in a limited folder does
 * the same, also when it is itself what was added whole.
 */
export async function foldIn(c: CommandContext, project: Project): Promise<void> {
  const whole = project.folders.filter((f) => !f.only).sort((a, b) => b.path.length - a.path.length);
  const all = showsAll(c.state, project.id);
  const moves: AddressMove[] = [];
  for (const folder of project.folders) {
    for (const relPath of folder.only ?? []) {
      const from = { folderId: folder.id, relPath };
      const found = await shownBy(whole, join(folder.path, relPath), all);
      const move = found && { from, to: found.at, folder: found.kind === "folder" };
      if (move && !bothKept(c, project, move)) moves.push(move);
    }
  }
  if (moves.length === 0) return;

  const changes = moves.map((m): EntryChange => {
    const path = join(project.folders.find((f) => f.id === m.from.folderId)!.path, m.from.relPath);
    const kind: EntryKind = m.folder ? "folder" : "file";
    return { op: "moved", from: { ...m.from, path, kind }, to: { ...m.to, path, kind } };
  });
  moveKept(c, project, moves);
  // One that is a folder of the project itself now needs no mark to be shown while empty.
  const shelf = c.state.shelf(project.id);
  const kept = shelf.value[KEPT_FOLDERS_KEY];
  if (Array.isArray(kept)) shelf.value[KEPT_FOLDERS_KEY] = kept.filter((id) => !project.folders.some((f) => id === `${f.id}:`));
  // It may have been open at both addresses.
  const { value: session } = c.state.session(project.id);
  for (const o of [session, ...session.groups]) for (const tabs of [o, o.split?.other]) if (tabs) tabs.tabs = tabs.tabs.filter((t, i) => tabs.tabs.findIndex((u) => fileId(u) === fileId(t)) === i);
  c.windows.forProject(project.id)?.send({ type: "files-edited", result: { changes, ...labels(project.id) } });

  for (const folder of [...project.folders]) {
    const left = folder.only?.filter((rel) => !moves.some((m) => m.from.folderId === folder.id && m.from.relPath === rel));
    if (left?.length === 0) c.state.removeFolder(project, folder.id);
    else if (left && left.length < folder.only!.length) c.state.setOnly(folder, left);
  }
  await c.windows.projectChanged(project);
}

/** Where one of these whole folders shows what is at the path; null when none does. */
export async function shownBy(folders: ProjectFolder[], path: string, all: boolean): Promise<{ at: FileAddress; kind: EntryKind } | null> {
  // The folder's real place first: it has the letters as the disk writes them.
  const real = join(realPath(dirname(path)), basename(path));
  for (const folder of folders) {
    if (realPath(folder.path) === real || folder.path === path) return { at: { folderId: folder.id, relPath: "" }, kind: "folder" };
    for (const rel of [relIn({ ...folder, path: realPath(folder.path) }, real), relIn(folder, path)]) {
      const kind = rel && (await shownAs(folder, rel, all));
      if (rel && kind) return { at: { folderId: folder.id, relPath: rel }, kind };
    }
  }
  return null;
}

/** Where a path is after a move, or null when the move doesn't touch it. */
function movedPath(path: string, change: EntryChange): string | null {
  if (change.op !== "moved") return null;
  const { from, to } = change;
  return path === from.path || path.startsWith(`${from.path}${sep}`) ? to.path + path.slice(from.path.length) : null;
}

/** Each project folder that has only some of its files, with their full paths. */
function* limitedFolders(c: CommandContext): Iterable<{ project: Project; folder: ProjectFolder; only: { rel: string; path: string }[] }> {
  for (const project of c.state.projects) {
    for (const folder of project.folders) if (folder.only) yield { project, folder, only: folder.only.map((rel) => ({ rel, path: join(folder.path, rel) })) };
  }
}

/** The path inside the folder, "/" separated, or null outside it. */
function relIn(folder: ProjectFolder, path: string): string | null {
  const rel = relative(folder.path, path);
  return rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : rel.split(sep).join("/");
}

/** A folder that has only some of its files gets what was just made in it, and
 *  the new name of what was renamed; answers the projects it changed. */
function listNew(c: CommandContext, changes: EntryChange[]): Set<Project> {
  const changed = new Set<Project>();
  for (const { project, folder, only } of limitedFolders(c)) {
    const add = changes.flatMap((ch) => {
      const made = ch.op !== "trashed" && ch.to.folderId === folder.id ? [ch.to.relPath] : [];
      return [...made, ...only.flatMap(({ path }) => relIn(folder, movedPath(path, ch) ?? "/") ?? [])];
    });
    let next = folder.only!;
    for (const rel of add) if (rel && !holds({ only: next }, rel)) next = [...next, rel];
    if (next === folder.only) continue;
    c.state.setOnly(folder, next);
    changed.add(project);
  }
  return changed;
}

/** The old names go once everything kept under them has moved. One that left
 *  the folder stays named, as does one in the Trash: it can come back. */
function dropOldNames(c: CommandContext, changes: EntryChange[]): void {
  for (const { folder, only } of limitedFolders(c)) {
    const gone = only.filter(({ path }) => changes.some((ch) => { const to = movedPath(path, ch); return to !== null && to !== path && relIn(folder, to) !== null; }));
    if (gone.length) c.state.setOnly(folder, folder.only!.filter((rel) => !gone.some((g) => g.rel === rel)));
  }
}

/** A change in the addresses of one project; a side outside it drops out. */
function inProject(c: CommandContext, project: Project, change: EntryChange): EntryChange[] {
  const at = (place: EntryPlace): EntryPlace | null => {
    const found = addressesOf(c, place.path).find((a) => a.project === project);
    return found ? { ...found.address, path: place.path, kind: place.kind } : null;
  };
  switch (change.op) {
    case "created":
    case "copied": {
      const to = at(change.to);
      if (!to) return [];
      return change.op === "created" ? [{ op: "created", to }] : [{ op: "copied", from: at(change.from) ?? change.from, to }];
    }
    case "moved": {
      const from = at(change.from);
      const to = at(change.to);
      if (from && to) return [{ op: "moved", from, to }];
      if (to) return [{ op: "created", to }];
      return from ? [{ op: "trashed", from, trash: change.to.path }] : [];
    }
    case "trashed": {
      const from = at(change.from);
      return from ? [{ op: "trashed", from, trash: change.trash }] : [];
    }
  }
}

/** Folders made here stay in the sidebar while they are empty. */
function keepFolders(c: CommandContext, project: Project, ids: string[]): void {
  const shelf = c.state.shelf(project.id);
  const kept = shelf.value[KEPT_FOLDERS_KEY];
  const list = Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string") : [];
  shelf.value[KEPT_FOLDERS_KEY] = [...new Set([...list, ...ids])];
  shelf.save();
}

function folderOf(place: Place): Place {
  // Followed: a link to a folder that the sidebar shows is a folder here too.
  const s = statSync(place.path, { throwIfNoEntry: false });
  if (!s) throw new UserError("not_found", `Nothing is at ${place.path}`);
  if (!s.isDirectory()) throw new UserError("invalid", `${place.path} is a file, not a folder.`);
  return place;
}

const placeAt = (place: Place, path: string): Place => child(place, relative(place.folder.path, path).split(sep).join("/"));

// ---- the operations ----

export async function createEntry(c: CommandContext, project: Project | null, parent: EntryRef, name: string, kind: EntryKind, text = "", data?: string): Promise<EditResult> {
  if (data !== undefined && (kind === "folder" || text !== "")) throw new UserError("invalid", "Bytes go only into a new file, and not with text.");
  const dir = placeOf(c, parent, project);
  const parts = name.split("/").filter((p, i, all) => p !== "" || i === all.length - 1);
  parts.forEach(checkName);
  const target = child(dir, [dir.relPath, ...parts].filter(Boolean).join("/"));
  const made = await makeFolders(dirname(target.path), dir.folder.path);
  if (kind === "folder") await createFolder(target.path);
  else await placeNewFile(target.path, data !== undefined ? Buffer.from(data, "base64") : encodeText(text, { bom: false, eol: "\n", mixed: false }));
  const changes: EntryChange[] = [...made.map((path) => ({ op: "created" as const, to: entryOf(placeAt(dir, path)) })), { op: "created", to: entryOf(target) }];
  return finish(c, dir.project, changes, { label: kind === "folder" ? "New Folder" : "New File", moves: [], made: await madeNow([made[0] ?? target.path]) });
}

export async function renameEntry(c: CommandContext, project: Project | null, ref: EntryRef, name: string): Promise<EditResult> {
  const from = placeOf(c, ref, project);
  requireEntry(c, from);
  checkName(name);
  const to = child(from, [dirname(from.relPath), name].filter((p) => p && p !== ".").join("/"));
  if (to.path !== from.path && (await exists(to.path)) && !(await sameInode(from.path, to.path))) throw taken(to.path);
  const before = entryOf(from);
  await moveEntry(from.path, to.path);
  return finish(c, from.project, [{ op: "moved", from: before, to: entryOf(to) }], { label: "Rename", moves: [{ from: from.path, to: to.path }], made: [] });
}

async function sameInode(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([lstat(a), lstat(b)]);
  return x.ino === y.ino && x.dev === y.dev;
}

/** The source of a copy: inside a project, or anywhere on the Mac (a Finder drop); only the target is checked as a place to write. */
function sourceOf(c: CommandContext, ref: EntryRef, project: Project | null): { place: Place | null; path: string } {
  try {
    const place = placeOf(c, ref, project);
    return { place, path: place.path };
  } catch (err) {
    if (!("path" in ref) || !(err instanceof UserError) || err.code !== "not_found" || !isAbsolute(ref.path)) throw err;
    const path = resolve(ref.path);
    if (!lstatSync(path, { throwIfNoEntry: false })) throw new UserError("not_found", `Nothing is at ${path}`);
    return { place: null, path };
  }
}

function outsideEntry(path: string): EntryPlace {
  return { folderId: "", relPath: "", path, kind: statSync(path).isDirectory() ? "folder" : "file" };
}

/** A folder can't go into itself or below itself. */
function refuseIntoItself(from: { path: string }, dir: Place): void {
  const rel = relative(from.path, dir.path);
  if (rel === "" || !(rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep))) {
    throw new UserError("invalid", `${from.path} can't go into itself.`);
  }
}

export async function moveEntries(c: CommandContext, project: Project | null, refs: EntryRef[], toRef: EntryRef): Promise<EditResult> {
  const dir = folderOf(placeOf(c, toRef, project));
  const froms = refs.map((r) => placeOf(c, r, project));
  froms.forEach((f) => requireEntry(c, f));
  for (const from of froms) refuseIntoItself(from, dir);
  const todo = froms.map((from) => ({ from, to: placeAt(dir, join(dir.path, basename(from.path))) })).filter(({ from, to }) => to.path !== from.path);
  // Every name is checked before anything moves; two of the same name can't both go in.
  const names = new Set<string>();
  for (const { to } of todo) {
    if (names.has(to.path.toLowerCase()) || (await exists(to.path))) throw taken(to.path);
    names.add(to.path.toLowerCase());
  }
  const changes: EntryChange[] = [];
  const moves: UndoStep["moves"] = [];
  const failure = await each(todo, async ({ from, to }) => {
    const before = entryOf(from);
    await moveEntry(from.path, to.path);
    changes.push({ op: "moved", from: before, to: entryOf(to) });
    moves.push({ from: from.path, to: to.path });
  });
  // Undo belongs to the window that moved it, or to the project the files came from.
  const result = await finish(c, project ?? froms[0]?.project ?? dir.project, changes, moves.length ? { label: "Move", moves, made: [] } : null);
  if (failure) throw stopped(failure, moves.length, todo.length, "moved");
  return result;
}

export async function copyEntries(c: CommandContext, project: Project | null, refs: EntryRef[], toRef: EntryRef | null, keepBoth: boolean): Promise<EditResult> {
  const froms = refs.map((r) => (toRef ? sourceOf(c, r, project) : { place: placeOf(c, r, project), path: "" })).map((f) => ({ ...f, path: f.place?.path ?? f.path }));
  for (const { place } of froms) if (place) requireEntry(c, place);
  const todo = froms.map((from) => {
    const dir = toRef ? folderOf(placeOf(c, toRef, project)) : from.place ? placeAt(from.place, dirname(from.path)) : null;
    if (!dir) throw new UserError("invalid", `${from.path} is in no project: it can be copied into one, not duplicated.`);
    refuseIntoItself(from, dir);
    return { from, dir };
  });
  if (!keepBoth) {
    const names = new Set<string>();
    for (const { from, dir } of todo) {
      const target = join(dir.path, basename(from.path));
      if (names.has(target.toLowerCase()) || (await exists(target))) throw taken(target);
      names.add(target.toLowerCase());
    }
  }
  const changes: EntryChange[] = [];
  const made: string[] = [];
  const failure = await each(todo, async ({ from, dir }) => {
    let target = join(dir.path, basename(from.path));
    if (await exists(target)) {
      if (!keepBoth) throw taken(target);
      target = await freeCopyName(dir.path, basename(from.path));
    }
    const to = placeAt(dir, target);
    const before = from.place ? entryOf(from.place) : outsideEntry(from.path);
    await copyEntry(from.path, to.path);
    changes.push({ op: "copied", from: before, to: entryOf(to) });
    made.push(to.path);
  });
  // From outside every project, undo belongs to the project it was copied into.
  const acting = project ?? froms[0]?.place?.project ?? todo[0]?.dir.project ?? null;
  const result = await finish(c, acting, changes, made.length ? { label: toRef ? "Copy" : "Duplicate", moves: [], made: await madeNow(made) } : null);
  if (failure) throw stopped(failure, made.length, todo.length, "copied");
  return result;
}

export async function trashEntries(c: CommandContext, project: Project | null, refs: EntryRef[], recursive: boolean): Promise<EditResult> {
  const places = refs.map((r) => placeOf(c, r, project));
  places.forEach((p) => requireEntry(c, p));
  for (const place of places) {
    const s = await lstat(place.path);
    if (s.isDirectory() && !recursive && !(await isEmptyFolder(place.path))) {
      throw new UserError("invalid", `${place.path} is a folder with files in it. To put it in the Trash with everything inside, add --recursive.`);
    }
  }
  const changes: EntryChange[] = [];
  const trashed: Trashed[] = [];
  const failure = await each(places, async (place) => {
    const before = entryOf(place);
    const [s, print] = [await lstat(place.path), await printOf(place.path)];
    noteOwnMove(place.path);
    const trash = await moveToTrash(place.path);
    changes.push({ op: "trashed", from: before, trash });
    trashed.push({ path: place.path, print, trash, ino: s.ino, dev: s.dev });
  });
  // A delete is a step of its own; a reject that removes a file keeps its own undo.
  const step = trashed.length && writtenBy() !== "settling" ? { label: "Delete", moves: [], made: [], trashed } : null;
  const result = await finish(c, places[0]?.project ?? project, changes, step);
  if (failure) throw stopped(failure, changes.length, places.length, "moved to the Trash");
  return result;
}

/** A step that can't be done any more leaves the stack, so the steps before it stay usable. */
function dropTop(c: CommandContext, project: Project, stacks: Map<string, UndoStep[]>, step: UndoStep, why: string): never {
  const stack = stacks.get(project.id);
  if (stack?.at(-1) === step) stack.pop();
  c.windows.forProject(project.id)?.send({ type: "files-edited", result: { changes: [], ...labels(project.id) } });
  const next = stacks === undoStacks ? "The next undo takes back the change before it." : "";
  throw new UserError("invalid", `${why} ${next}`.trim());
}

/** Where a deleted entry is in the Trash now: found by what it is, not by its name, which the Trash may change. */
async function inTrash(item: Trashed): Promise<string | null> {
  if (headless || item.trash !== "the Trash") {
    const s = await lstat(item.trash).catch(() => null);
    return s && s.ino === item.ino && s.dev === item.dev ? item.trash : null;
  }
  const dirs = [join(homedir(), ".Trash")];
  const volume = /^\/Volumes\/[^/]+/.exec(item.path)?.[0];
  if (volume && process.getuid) dirs.push(join(volume, ".Trashes", String(process.getuid())));
  for (const dir of dirs) {
    for (const name of await readdir(dir).catch(() => [])) {
      const s = await lstat(join(dir, name)).catch(() => null);
      if (s && s.ino === item.ino && s.dev === item.dev) return join(dir, name);
    }
  }
  return null;
}

/** Undo of a delete: each entry comes back from the Trash when it is there unchanged and its place is free. */
async function undoDelete(c: CommandContext, project: Project, step: UndoStep): Promise<EditResult> {
  const found: { item: Trashed; at: string }[] = [];
  for (const item of step.trashed!) {
    const at = await inTrash(item);
    const where = at ?? (item.trash === "the Trash" ? "the Trash" : item.trash);
    if (!at) dropTop(c, project, undoStacks, step, `Can't undo Delete: ${item.path} is not in the Trash any more, so nothing was put back.`);
    if ((await printOf(at)) !== item.print) dropTop(c, project, undoStacks, step, `Can't undo Delete: ${item.path} was changed in the Trash since, so it stays at ${where}. Put it back from Finder.`);
    if (await exists(item.path)) dropTop(c, project, undoStacks, step, `Can't undo Delete: ${item.path} is taken again, so the deleted one stays at ${where}. Put it back from Finder.`);
    found.push({ item, at });
  }
  undoStacks.get(project.id)?.pop();
  const changes: EntryChange[] = [];
  const back: Made[] = [];
  const failure = await each(found, async ({ item, at }) => {
    const place = placeOf(c, { path: item.path }, null);
    await makeFolders(dirname(item.path), place.folder.path);
    await moveEntry(at, item.path);
    changes.push({ op: "created", to: entryOf(placeOf(c, { path: item.path }, null)) });
    back.push({ path: item.path, print: await printOf(item.path) });
  });
  if (failure) push(undoStacks, project.id, { ...step, trashed: step.trashed!.filter((t) => !back.some((b) => b.path === t.path)) });
  if (back.length) push(redoStacks, project.id, { label: step.label, moves: [], made: [], again: back });
  const result = await finish(c, project, changes, null);
  if (failure) throw stopped(failure, back.length, found.length, "put back");
  return result;
}

/** Redo of a delete: what came back goes to the Trash again, when nobody changed it since. */
async function redoDelete(c: CommandContext, project: Project, step: UndoStep): Promise<EditResult> {
  for (const { path, print } of step.again!) {
    if (!(await exists(path))) dropTop(c, project, redoStacks, step, `Can't redo Delete: ${path} is not there any more.`);
    if ((await printOf(path)) !== print) dropTop(c, project, redoStacks, step, `Can't redo Delete: ${path} was changed since, so it stays.`);
  }
  redoStacks.get(project.id)?.pop();
  return trashEntries(c, project, step.again!.map(({ path }) => ({ path })), true);
}

/**
 * Links that followed a rename or move go back with it (or forward again with
 * a redo), each document only while its text is what the rename left; one
 * changed since keeps its links, and the answer lists them.
 */
async function swapLinks(c: CommandContext, edits: LinkEdit[], movedTo: (path: string) => string, backwards: boolean): Promise<{ update: LinksUpdate; next: LinkEdit[] }> {
  const files: LinkFileUpdate[] = [];
  const next: LinkEdit[] = [];
  for (const edit of edits) {
    const path = movedTo(edit.path);
    const want = backwards ? edit.now : edit.was;
    const put = backwards ? edit.was : edit.now;
    const fixes = edit.fixes.map((f) => (backwards ? { line: f.line, from: f.to, to: f.from } : f));
    const entry: LinkFileUpdate = { path, project: edit.project, fixes, skipped: null };
    files.push(entry);
    const disk = await readForEdit(c, null, { path }).catch(() => null);
    if (!disk || disk.readOnly || disk.text !== want) {
      entry.skipped = disk ? "it was changed since, so its links stay as they are" : "it is not there any more";
      continue;
    }
    const answer = await saveText(c, null, { path }, put, disk.version);
    if (answer.kind !== "saved") {
      entry.skipped = "it changed while Filemark was writing, so its links stay as they are";
      continue;
    }
    next.push({ ...edit, path });
  }
  const count = files.reduce((n, f) => n + (f.skipped ? 0 : f.fixes.length), 0);
  return { update: { files, count, written: true }, next };
}

/** Where a path is after these moves. */
function afterMoves(moves: { from: string; to: string }[]): (path: string) => string {
  return (path) => {
    for (const { from, to } of moves) if (path === from || path.startsWith(`${from}${sep}`)) return to + path.slice(from.length);
    return path;
  };
}

/**
 * The links an update just changed join the rename or move they followed, so
 * its undo puts them back. Only the last step of a project, and only when
 * the moves are its moves.
 */
export function joinLinks(projectIds: readonly string[], moves: readonly { from: string; to: string }[], edits: LinkEdit[]): void {
  if (!edits.length) return;
  for (const id of projectIds) {
    const top = undoStacks.get(id)?.at(-1);
    if (!top || !moves.length || !moves.every((m) => top.moves.some((t) => t.from === m.from && t.to === m.to))) continue;
    top.links = [...(top.links ?? []), ...edits];
    return;
  }
}

export async function undoLast(c: CommandContext, project: Project): Promise<EditResult> {
  const stack = undoStacks.get(project.id) ?? [];
  const step = stack.at(-1);
  if (!step) throw new UserError("not_found", "Nothing to undo in this project.");
  if (step.trashed) return undoDelete(c, project, step);
  for (const { from, to } of step.moves) {
    if (!(await exists(to))) dropTop(c, project, undoStacks, step, `Can't undo ${step.label}: ${to} is not there any more, so nothing was undone.`);
    if ((await exists(from)) && !(await sameInode(from, to))) throw new UserError("invalid", `Can't undo ${step.label}: ${from} is taken again.`);
  }
  // Text or files that came since would go with it, so then nothing is undone.
  for (const { path, print } of step.made) {
    if ((await exists(path)) && (await printOf(path)) !== print) {
      // It can't be undone any more, and must not stand in the way of the steps before it.
      dropTop(c, project, undoStacks, step, `Can't undo ${step.label}: ${path} was changed since, so it stays. To remove it, delete it.`);
    }
  }
  if (!step.moves.length && step.made.length && !(await Promise.all(step.made.map((m) => exists(m.path)))).some(Boolean)) {
    dropTop(c, project, undoStacks, step, `Can't undo ${step.label}: ${step.made.map((m) => m.path).join(", ")} is not there any more, so nothing was undone.`);
  }
  stack.pop();
  const changes: EntryChange[] = [];
  const back: UndoStep["moves"] = [];
  const held: { path: string; at: string }[] = [];
  const stamp = `${Date.now()}-${randomBytes(3).toString("hex")}`;
  const failure =
    (await each([...step.moves].reverse(), async (move) => {
      changes.push(await moveBetween(c, move.to, move.from));
      back.unshift(move);
    })) ??
    // What was made waits in the app's home, so a redo can bring it back.
    (await each([...step.made.entries()], async ([i, { path }]) => {
      if (!(await exists(path))) return;
      const before = entryOf(placeOf(c, { path }, null));
      const at = join(c.state.home, UNDONE, stamp, String(i), basename(path));
      await mkdir(dirname(at), { recursive: true });
      await moveEntry(path, at);
      held.push({ path, at });
      changes.push({ op: "trashed", from: before, trash: at });
    }));
  if (failure) {
    // The part not taken back stays the next step to undo.
    const gone = new Set(held.map((h) => h.path));
    push(undoStacks, project.id, { label: step.label, moves: step.moves.filter((m) => !back.includes(m)), made: step.made.filter((m) => !gone.has(m.path)), links: step.links });
  }
  // The links go back only with the whole move.
  const links = !failure && step.links ? await swapLinks(c, step.links, afterMoves(step.moves.map((m) => ({ from: m.to, to: m.from })).reverse()), true) : null;
  if (!failure || changes.length) push(redoStacks, project.id, { label: step.label, moves: back, made: [], held, ...(links && { links: links.next }) });
  const result = await finish(c, project, changes, null);
  if (failure) throw stopped(failure, changes.length, step.moves.length + step.made.length, "undone");
  return links ? { ...result, links: links.update } : result;
}

/** Does again what the last undo took back. */
export async function redoLast(c: CommandContext, project: Project): Promise<EditResult> {
  const stack = redoStacks.get(project.id) ?? [];
  const step = stack.at(-1);
  if (!step) throw new UserError("not_found", "Nothing to redo in this project.");
  if (step.again) return redoDelete(c, project, step);
  for (const { path } of step.held ?? []) if (await exists(path)) throw new UserError("invalid", `Can't redo ${step.label}: ${path} is taken again.`);
  for (const { from, to } of step.moves) {
    if (!(await exists(from))) dropTop(c, project, redoStacks, step, `Can't redo ${step.label}: ${from} is not there any more, so nothing was done again.`);
    if ((await exists(to)) && !(await sameInode(from, to))) throw new UserError("invalid", `Can't redo ${step.label}: ${to} is taken again.`);
  }
  for (const { at, path } of step.held ?? []) if (!(await exists(at))) dropTop(c, project, redoStacks, step, `Can't redo ${step.label}: ${path} can't come back any more.`);
  stack.pop();
  const changes: EntryChange[] = [];
  const again: UndoStep["moves"] = [];
  const back: string[] = [];
  const failure =
    (await each(step.held ?? [], async ({ path, at }) => {
      await makeFolders(dirname(path), placeOf(c, { path }, null).folder.path);
      await moveEntry(at, path);
      changes.push({ op: "created", to: entryOf(placeOf(c, { path }, null)) });
      back.push(path);
    })) ??
    (await each(step.moves, async (move) => {
      changes.push(await moveBetween(c, move.from, move.to));
      again.push(move);
    }));
  if (failure) push(redoStacks, project.id, { ...step, moves: step.moves.filter((m) => !again.includes(m)), held: step.held?.filter((h) => !back.includes(h.path)) });
  const links = !failure && step.links ? await swapLinks(c, step.links, afterMoves(step.moves), false) : null;
  if (!failure || changes.length) push(undoStacks, project.id, { label: step.label, moves: again, made: await madeNow(back), ...(links && { links: links.next }) });
  const result = await finish(c, project, changes, null);
  if (failure) throw stopped(failure, changes.length, step.moves.length + (step.held?.length ?? 0), "done again");
  return links ? { ...result, links: links.update } : result;
}

async function moveBetween(c: CommandContext, from: string, to: string): Promise<EntryChange> {
  const at = placeOf(c, { path: from }, null);
  const before = entryOf(at);
  // Its old name is no longer one of the folder's when the project has only some files of it.
  const back = at.folder.only && relIn(at.folder, to) !== null ? placeAt(at, to) : null;
  await moveEntry(from, to);
  return { op: "moved", from: before, to: entryOf(back ?? placeOf(c, { path: to }, null)) };
}

// ---- text ----

export async function readForEdit(c: CommandContext, project: Project | null, ref: EntryRef): Promise<TextForEdit> {
  const place = placeOf(c, ref, project);
  const s = await stat(place.path).catch(() => null);
  if (!s?.isFile()) throw new UserError("not_found", `No file at ${place.path}`);
  const bytes = await readFile(place.path);
  const version = versionOf(bytes, s.mtimeMs);
  const decoded = decodeText(bytes);
  const file = entryOf(place);
  if ("readOnly" in decoded) return { file, text: "", version, format: { bom: false, eol: "\n", mixed: false }, readOnly: decoded.readOnly };
  return { file, text: decoded.text, version, format: decoded.format };
}

/**
 * Saves only over the version the text was typed on; a new file only where none is.
 * `exact`: the text is the file's bytes as exactText reads them (a review's reject
 * or undo), written as they are; otherwise it is the editor's, in the file's format.
 */
export async function saveText(c: CommandContext, project: Project | null, ref: EntryRef, text: string, version: DiskVersion | null, exact = false): Promise<SaveAnswer> {
  const place = placeOf(c, ref, project);
  // settings.jsonc: one save at a time, and the app's own setting changes wait for it.
  if (place.appFile) return c.state.settings.exclusive(() => saveAppFile(c, place, text, version));
  if (version === null) {
    if (await exists(place.path)) return { kind: "conflict", file: entryOf(place), disk: await diskText(place) };
    await makeFolders(dirname(place.path), place.folder.path);
    const bytes = exact ? Buffer.from(text, "utf8") : encodeText(text, { bom: false, eol: "\n", mixed: false });
    await placeNewFile(place.path, bytes);
    const written = await stat(place.path);
    await wrote(c, place, null, exactOf(bytes) ?? text, written.size, written.mtimeMs);
    await finish(c, place.project, [{ op: "created", to: entryOf(place) }], null);
    return { kind: "saved", file: entryOf(place), version: versionOf(await readFile(place.path), written.mtimeMs) };
  }
  requireEntry(c, place);
  const keep = join(c.state.home, "save-backup", `${Date.now()}-${basename(place.path)}`);
  const result = await writeOver(place.path, version, text, keep, exact);
  if ("conflict" in result) {
    return { kind: "conflict", file: entryOf(place), disk: result.conflict ? textOf(result.conflict.bytes, result.conflict.version) : null };
  }
  // writeOver has checked that the disk still had the version typed on, so its old bytes are that version.
  await wrote(c, place, exactOf(result.old), exactOf(result.bytes) ?? text, result.written.size, result.written.mtimeMs);
  return { kind: "saved", file: entryOf(place), version: result.written };
}

/** settings.jsonc: saved over the version it was read at, or made when it is not there yet. */
async function saveAppFile(c: CommandContext, place: Place, text: string, version: DiskVersion | null): Promise<SaveAnswer> {
  if (version === null) {
    if (await exists(place.path)) return { kind: "conflict", file: entryOf(place), disk: await diskText(place) };
    await placeNewFile(place.path, encodeText(text, { bom: false, eol: "\n", mixed: false }));
  } else {
    const keep = join(c.state.home, "save-backup", `${Date.now()}-${basename(place.path)}`);
    const result = await writeOver(place.path, version, text, keep);
    if ("conflict" in result) {
      return { kind: "conflict", file: entryOf(place), disk: result.conflict ? textOf(result.conflict.bytes, result.conflict.version) : null };
    }
  }
  const bytes = await readFile(place.path);
  const written = await stat(place.path);
  noteOwnWrite(place.path, written.size, written.mtimeMs);
  // Every window takes the saved settings at once, not when the watcher sees it.
  c.state.settings.reload();
  return { kind: "saved", file: entryOf(place), version: versionOf(bytes, written.mtimeMs) };
}

async function diskText(place: Place): Promise<{ text: string; version: DiskVersion } | null> {
  const s = await stat(place.path).catch(() => null);
  if (!s?.isFile()) return null;
  const bytes = await readFile(place.path);
  return textOf(bytes, versionOf(bytes, s.mtimeMs));
}

function textOf(bytes: Buffer, version: DiskVersion): { text: string; version: DiskVersion } {
  const decoded = decodeText(bytes);
  return { text: "readOnly" in decoded ? "" : decoded.text, version };
}

/** Bytes Filemark read or wrote as exact text; they were text when it read or made them. */
function exactOf(bytes: Buffer): string | null {
  const exact = exactText(bytes);
  return "text" in exact ? exact.text : null;
}

/** Our own save: not unread, and the watcher's report of it does not reload the text. `was` and `text` are exact texts. */
async function wrote(c: CommandContext, place: Place, was: string | null, text: string, size: number, mtimeMs: number): Promise<void> {
  const writer = writtenBy();
  // An open editor takes over what the command line or a reject wrote, like any change from outside.
  if (!writer) noteOwnWrite(place.path, size, mtimeMs);
  for (const { project, address } of addressesOf(c, place.path)) {
    savedHere(c, project, address, was, text, size, mtimeMs);
    // Not read: the window did not show it being written.
    if (writer === "outside" || writer === "command") continue;
    const shelf = c.state.shelf(project.id);
    const read = shelf.value[READ_KEY];
    const state = isReadState(read) ? read : { since: Date.now(), read: {} };
    state.read[fileId(address)] = mtimeMs;
    shelf.value[READ_KEY] = state;
    shelf.save();
  }
}

/** `file write`: text from the command line, never over the window's unsaved text unless forced. */
export async function writeFromCli(c: CommandContext, path: string, text: string, create: boolean, force: boolean): Promise<SaveAnswer> {
  const place = placeOf(c, { path }, null);
  const there = await exists(place.path);
  if (!there && !create) throw new UserError("not_found", `${path} does not exist. To make it: add --create.`);
  if (there && (await lstat(place.path)).isDirectory()) throw new UserError("invalid", `${path} is a folder.`);
  const holding = addressesOf(c, place.path).filter(({ project, address }) => unsavedOf(c, project.id).value[fileId(address)]);
  if (holding.length && !force) {
    throw new UserError("invalid", `The window of ${holding.map((h) => h.project.name).join(", ")} has unsaved text for ${path}. Nothing was written. To write anyway (the window keeps its text): add --force.`);
  }
  if (!there) return saveText(c, place.project, { path }, text, null);
  const bytes = await readFile(place.path);
  const s = await stat(place.path);
  return saveText(c, place.project, { path }, text, versionOf(bytes, s.mtimeMs));
}

// ---- unsaved text ----

export function unsavedGet(c: CommandContext, project: Project, ref: EntryRef): UnsavedText | null {
  const place = placeOf(c, ref, project);
  return unsavedOf(c, project.id).value[fileId(entryOf(place))] ?? null;
}

export function unsavedSet(c: CommandContext, project: Project, ref: EntryRef, text: string, version: DiskVersion | null): void {
  const file = entryOf(placeOf(c, ref, project));
  const store = unsavedOf(c, project.id);
  store.value[fileId(file)] = { file, text, version, savedAt: Date.now() };
  // At once: it has to be there after a crash.
  store.saveNow();
}

export function unsavedDelete(c: CommandContext, project: Project, ref: EntryRef): void {
  const file = entryOf(placeOf(c, ref, project));
  const store = unsavedOf(c, project.id);
  if (!(fileId(file) in store.value)) return;
  delete store.value[fileId(file)];
  store.saveNow();
}

export function unsavedList(c: CommandContext, project: Project): UnsavedText[] {
  return Object.values(unsavedOf(c, project.id).value);
}

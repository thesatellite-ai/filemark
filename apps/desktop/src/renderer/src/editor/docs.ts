import type * as Api from "monaco-editor/editor";
import { create } from "zustand";
import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress } from "../../../shared/contract";
import type { DiskVersion, EditCall, EditCallAnswer, EntryPlace, TextForEdit, UnsavedText } from "../../../shared/requests/edit";
import { bridge } from "../bridge";
import { useWindow } from "../windowState";
import { movedFile } from "./editors";
import { loadMonaco, monacoNow } from "./monaco/load";
import type { Monaco } from "./monaco/setup";

/**
 * The text of every file being edited: one Monaco model per file, shared by
 * both sides and every editor that shows it, so typing, undo and the cursor's
 * history are the same wherever the file is. Unsaved text is also handed to the
 * main process, which keeps it on disk, so a crash, a quit or an update loses
 * nothing; it comes back here when the window starts.
 */

/** What the editor knows about one file besides its text. */
export interface Doc {
  /** The disk's state the text was read at or last saved as. */
  version: DiskVersion | null;
  /** Why it can't be changed here; null when it can. */
  readOnly: string | null;
  /** "changed": the disk has another text than the one this text was typed on;
   *  "gone": the file is not on disk any more. Only shown with unsaved text,
   *  as a file without any follows the disk by itself. */
  disk: "same" | "changed" | "gone";
  /** The last save found a newer text on disk and wrote nothing. */
  conflict: boolean;
}

interface DocsState {
  docs: Readonly<Record<string, Doc>>;
  /** Files with unsaved text, open or not. */
  unsaved: ReadonlySet<string>;
  /** The unsaved text the page shows, by file; updated a moment after typing stops. */
  shownText: Readonly<Record<string, string>>;
}

export const useDocs = create<DocsState>(() => ({ docs: {}, unsaved: new Set(), shownText: {} }));

interface Open {
  model: Api.editor.ITextModel;
  /** The model's alternative version at the last save; -1 while the text came from a backup. */
  savedAt: number;
  /** The disk's text as last read, for comparing and for going back to it. */
  diskText: string;
  listener: Api.IDisposable;
}

const open = new Map<string, Open>();
/** Unsaved text from before the window started, by file. */
const backups = new Map<string, UnsavedText>();
/** Where each file with kept text is: one gone from disk is in no folder listing, so the library may not know it. */
const keptPlaces = new Map<string, FileAddress>();

/** Every call goes through the window's own project. */
export const edit = <C extends EditCall>(call: C): Promise<EditCallAnswer[C["cmd"]]> => bridge.edit(call);

export function addressOfId(id: string): FileAddress | null {
  const file = useLibrary.getState().files[id];
  return file ? { folderId: file.folderId ?? "", relPath: file.path } : (keptPlaces.get(id) ?? null);
}

export const modelOf = (id: string): Api.editor.ITextModel | null => open.get(id)?.model ?? null;

/** The file a model shows now. Its uri keeps the name it opened with, as a rename keeps the model (and its undo). */
export function idOfModel(model: Api.editor.ITextModel): string | null {
  for (const [id, entry] of open) if (entry.model === model) return id;
  return null;
}
export const docOf = (id: string): Doc | null => useDocs.getState().docs[id] ?? null;
export const isUnsaved = (id: string): boolean => useDocs.getState().unsaved.has(id);
export const diskTextOf = (id: string): string | null => open.get(id)?.diskText ?? null;

function setDoc(id: string, change: Partial<Doc>): void {
  useDocs.setState((s) => {
    const before = s.docs[id] ?? { version: null, readOnly: null, disk: "same", conflict: false };
    return { docs: { ...s.docs, [id]: { ...before, ...change } } };
  });
}

function setUnsaved(id: string, on: boolean, text?: string): void {
  useDocs.setState((s) => {
    const unsaved = new Set(s.unsaved);
    const shownText = { ...s.shownText };
    if (on) {
      unsaved.add(id);
      if (text !== undefined) shownText[id] = text;
    } else {
      unsaved.delete(id);
      delete shownText[id];
    }
    return { unsaved, shownText };
  });
}

/** Unsaved text from before this window started: their tabs show a dot at once. */
export async function loadBackups(): Promise<void> {
  const list = await edit({ cmd: "unsaved-list" });
  for (const backup of list) {
    const id = fileId(backup.file);
    backups.set(id, backup);
    keptPlaces.set(id, { folderId: backup.file.folderId, relPath: backup.file.relPath });
    setUnsaved(id, true, backup.text);
  }
}

/** How long typing rests before the unsaved text is kept and the page follows. */
const BACKUP_MS = 250;
const SHOW_MS = 200;
const timers = new Map<string, { backup?: number; show?: number; auto?: number }>();

function timerOf(id: string): { backup?: number; show?: number; auto?: number } {
  let t = timers.get(id);
  if (!t) timers.set(id, (t = {}));
  return t;
}

/** Hands the unsaved text (or its end) to the main process now. */
export function keepNow(id: string): Promise<void> {
  const t = timerOf(id);
  window.clearTimeout(t.backup);
  t.backup = undefined;
  const entry = open.get(id);
  const address = addressOfId(id);
  if (!entry || !address) return Promise.resolve();
  const unsaved = isUnsaved(id);
  const version = docOf(id)?.version ?? null;
  return (unsaved ? edit({ cmd: "unsaved-set", entry: address, text: entry.model.getValue(), version }) : edit({ cmd: "unsaved-delete", entry: address })).then(
    () => undefined,
    (err: unknown) => useWindow.getState().notify(`Could not keep the unsaved text: ${err instanceof Error ? err.message : String(err)}`),
  );
}

/** Every unsaved text still waiting for its pause, kept now: before the page reloads or closes. */
export function keepAllNow(): Promise<void> {
  return Promise.all([...timers].filter(([, t]) => t.backup !== undefined).map(([id]) => keepNow(id))).then(() => undefined);
}

/** Runs after each change of a model's text. */
let afterChange: (id: string) => void = () => {};
export function onChange(listener: (id: string) => void): void {
  afterChange = listener;
}

function changed(id: string): void {
  const entry = open.get(id);
  if (!entry) return;
  const dirty = entry.savedAt !== entry.model.getAlternativeVersionId();
  if (dirty !== isUnsaved(id)) setUnsaved(id, dirty, dirty ? entry.model.getValue() : undefined);
  const t = timerOf(id);
  window.clearTimeout(t.backup);
  t.backup = window.setTimeout(() => void keepNow(id), BACKUP_MS);
  window.clearTimeout(t.show);
  if (dirty) t.show = window.setTimeout(() => setUnsaved(id, isUnsaved(id), open.get(id)?.model.getValue()), SHOW_MS);
  afterChange(id);
}

const opening = new Map<string, Promise<Api.editor.ITextModel | null>>();

/** The model of a file, read from disk (or its backup) the first time. Null when it can't be read. */
export function openDoc(id: string): Promise<Api.editor.ITextModel | null> {
  const known = open.get(id);
  if (known) return Promise.resolve(known.model);
  let pending = opening.get(id);
  if (!pending) {
    pending = read(id).finally(() => opening.delete(id));
    opening.set(id, pending);
  }
  return pending;
}

/** Why a file as read can't be changed here; null when it can. */
const readOnlyOf = (answer: TextForEdit): string | null =>
  answer.readOnly ?? (answer.format.mixed ? "Its lines end in different ways (or with a CR alone), which this editor would make the same." : null);

const uriOf = (monaco: Monaco, address: FileAddress): Api.Uri => monaco.Uri.from({ scheme: "filemark", path: `/${address.folderId}/${address.relPath}` });

async function read(id: string): Promise<Api.editor.ITextModel | null> {
  const address = addressOfId(id);
  if (!address) return null;
  const [monaco, answer] = await Promise.all([loadMonaco(), edit({ cmd: "read", entry: address }).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err))))]);
  const known = open.get(id);
  if (known) return known.model;
  const backup = backups.get(id) ?? null;
  if (answer instanceof Error) {
    if (!backup) throw answer;
    // The file went while the window was closed: its text shows, and a save
    // makes the file again, the same as when it goes while the window is open.
    // A file that has another name now is not guessed.
    backups.delete(id);
    const model = monaco.editor.createModel(backup.text, undefined, uriOf(monaco, address));
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    open.set(id, { model, savedAt: -1, diskText: "", listener: model.onDidChangeContent(() => changed(id)) });
    setDoc(id, { version: backup.version, readOnly: null, disk: "gone", conflict: false });
    setUnsaved(id, true, backup.text);
    return model;
  }
  backups.delete(id);
  // Kept text is never dropped here, whatever became of the file meanwhile. When
  // the disk has another text than it was typed on, it is the same as a change
  // on disk while typing: the version stays the old one, so a save asks first.
  const otherDisk = backup !== null && backup.version?.hash !== answer.version.hash;
  const readOnly = otherDisk ? null : readOnlyOf(answer);
  const text = backup ? backup.text : answer.text;
  const model = monaco.editor.createModel(text, undefined, uriOf(monaco, address));
  // Line endings are the file's own when it is saved (main writes them).
  model.setEOL(monaco.editor.EndOfLineSequence.LF);
  const entry: Open = { model, savedAt: backup ? -1 : model.getAlternativeVersionId(), diskText: answer.text, listener: model.onDidChangeContent(() => changed(id)) };
  open.set(id, entry);
  setDoc(id, { version: otherDisk ? backup.version : answer.version, readOnly, disk: otherDisk ? "changed" : "same", conflict: false });
  if (backup) setUnsaved(id, true, text);
  return model;
}

/** Frees a file's model; its unsaved text must be saved or dropped first. */
export function closeDoc(id: string): void {
  const entry = open.get(id);
  if (!entry || isUnsaved(id)) return;
  entry.listener.dispose();
  entry.model.dispose();
  open.delete(id);
  keptPlaces.delete(id);
  const t = timers.get(id);
  if (t) for (const handle of Object.values(t)) window.clearTimeout(handle);
  timers.delete(id);
  useDocs.setState((s) => {
    const docs = { ...s.docs };
    delete docs[id];
    return { docs };
  });
}

export const openIds = (): string[] => [...open.keys()];

/** Replaces the whole text in one undoable step, keeping the cursor where it can. */
function replaceText(model: Api.editor.ITextModel, text: string): void {
  if (model.getValue() === text) return;
  model.pushStackElement();
  model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
  model.pushStackElement();
}

/** The text is the disk's from now on: no dot, nothing to keep. */
function markSaved(id: string, version: DiskVersion, diskText: string): void {
  const entry = open.get(id);
  if (!entry) return;
  entry.savedAt = entry.model.getAlternativeVersionId();
  entry.diskText = diskText;
  setDoc(id, { version, disk: "same", conflict: false });
  setUnsaved(id, false);
  void keepNow(id);
}

export type SaveResult = "saved" | "conflict" | "failed" | "nothing";

/**
 * Writes the text when the disk still has the text it was typed on. `force`:
 * writes over a newer disk text too (keep mine), or makes a file that is gone.
 */
export async function save(id: string, force = false): Promise<SaveResult> {
  const entry = open.get(id);
  const address = addressOfId(id);
  const doc = docOf(id);
  if (!entry || !address || !doc) return "nothing";
  if (doc.readOnly) {
    useWindow.getState().notify(`This file can't be saved here. ${doc.readOnly}`);
    return "failed";
  }
  const text = entry.model.getValue();
  const at = entry.model.getAlternativeVersionId();
  let version = doc.version;
  if (force) {
    const now = await edit({ cmd: "read", entry: address }).catch(() => null);
    version = now ? now.version : null;
  } else if (doc.disk === "gone") version = null;
  try {
    const answer = await edit({ cmd: "save", entry: address, text, version });
    if (answer.kind === "conflict") {
      setDoc(id, { conflict: true, disk: answer.disk ? "changed" : "gone" });
      if (answer.disk) entry.diskText = answer.disk.text;
      return "conflict";
    }
    savedNow(id, answer.file, answer.version);
    // Typing during the save stays unsaved.
    if (entry.model.getAlternativeVersionId() === at) markSaved(id, answer.version, text);
    else {
      entry.diskText = text;
      setDoc(id, { version: answer.version, disk: "same", conflict: false });
    }
    return "saved";
  } catch (err) {
    useWindow.getState().notify(`Could not save ${address.relPath}: ${err instanceof Error ? err.message : String(err)}`);
    return "failed";
  }
}

/** Told after each save, so a save never makes the file "changed since read". */
let onSaved: (place: EntryPlace, version: DiskVersion) => void = () => {};
export function whenSaved(listener: typeof onSaved): void {
  onSaved = listener;
}
function savedNow(_id: string, place: EntryPlace, version: DiskVersion): void {
  onSaved(place, version);
}

/** Back to the disk's text, as one undoable step. */
export async function revert(id: string): Promise<boolean> {
  const entry = open.get(id);
  const address = addressOfId(id);
  if (!address) return false;
  if (!entry) {
    // Unsaved text of a file that is not open: dropping it is all there is.
    backups.delete(id);
    keptPlaces.delete(id);
    setUnsaved(id, false);
    await edit({ cmd: "unsaved-delete", entry: address });
    return true;
  }
  let answer: TextForEdit;
  try {
    answer = await edit({ cmd: "read", entry: address });
  } catch {
    useWindow.getState().notify(`${address.relPath} is not on disk, so there is nothing to go back to.`);
    return false;
  }
  replaceText(entry.model, answer.text);
  markSaved(id, answer.version, answer.text);
  setDoc(id, { readOnly: readOnlyOf(answer) });
  return true;
}

/** Drops the unsaved text, for "Don't Save". The model goes back to the disk's text. */
export async function discard(id: string): Promise<void> {
  if (!open.has(id)) return void (await revert(id));
  const entry = open.get(id)!;
  replaceText(entry.model, entry.diskText);
  entry.savedAt = entry.model.getAlternativeVersionId();
  setUnsaved(id, false);
  setDoc(id, { disk: docOf(id)?.disk === "gone" ? "gone" : "same", conflict: false });
  await keepNow(id);
}

/**
 * The file may have changed on disk. Without unsaved text the editor takes
 * the new text (undo brings back the old); with some, it only says so.
 */
export async function diskChanged(id: string): Promise<void> {
  const entry = open.get(id);
  const address = addressOfId(id);
  if (!entry || !address) return;
  let answer: TextForEdit;
  try {
    answer = await edit({ cmd: "read", entry: address });
  } catch {
    setDoc(id, { disk: "gone" });
    return;
  }
  const doc = docOf(id);
  if (doc?.version?.hash === answer.version.hash) {
    // A file that came back with the text it was typed on: that text is the disk's again.
    entry.diskText = answer.text;
    if (doc.disk !== "same") setDoc(id, { disk: "same", version: answer.version });
    return;
  }
  entry.diskText = answer.text;
  if (!isUnsaved(id)) {
    replaceText(entry.model, answer.text);
    markSaved(id, answer.version, answer.text);
    setDoc(id, { readOnly: readOnlyOf(answer) });
    return;
  }
  setDoc(id, { disk: "changed" });
}

/** The file is gone from disk: its text stays, and saving makes it again. */
export function diskGone(id: string): void {
  if (open.has(id)) setDoc(id, { disk: "gone" });
}

/** "Use the disk's text": the unsaved text goes, as one undoable step. */
export async function takeDisk(id: string): Promise<void> {
  await revert(id);
}

/** A file was renamed or moved: its text and state go with it. */
export function moved(from: string, to: string): void {
  movedFile(from, to);
  const entry = open.get(from);
  if (entry) {
    open.delete(from);
    open.set(to, entry);
    entry.listener.dispose();
    entry.listener = entry.model.onDidChangeContent(() => changed(to));
    const monaco = monacoNow();
    const language = monaco?.languages.getLanguages().find((l) => l.extensions?.some((ext) => to.toLowerCase().endsWith(ext)));
    if (monaco && language) monaco.editor.setModelLanguage(entry.model, language.id);
  }
  if (keptPlaces.delete(from)) {
    // Folder ids have no ":", so the first one ends it.
    const at = to.indexOf(":");
    keptPlaces.set(to, { folderId: to.slice(0, at), relPath: to.slice(at + 1) });
  }
  const backup = backups.get(from);
  if (backup) {
    backups.delete(from);
    backups.set(to, backup);
  }
  const t = timers.get(from);
  if (t) {
    timers.delete(from);
    timers.set(to, t);
  }
  useDocs.setState((s) => {
    const docs = { ...s.docs };
    if (docs[from]) {
      docs[to] = docs[from]!;
      delete docs[from];
    }
    const unsaved = new Set(s.unsaved);
    const shownText = { ...s.shownText };
    if (unsaved.delete(from)) unsaved.add(to);
    if (shownText[from] !== undefined) {
      shownText[to] = shownText[from]!;
      delete shownText[from];
    }
    return { docs, unsaved, shownText };
  });
}

/** The text for the page: unsaved text when there is some, else null (the disk's). */
export const shownTextOf = (id: string | null): string | null => (id ? (useDocs.getState().shownText[id] ?? null) : null);

/** The current text of a file with unsaved text, now (not after the pause). */
export const textNow = (id: string): string | null => open.get(id)?.model.getValue() ?? backups.get(id)?.text ?? null;

/** Saves on its own after a pause, when the setting says so. */
export function scheduleAutoSave(id: string): void {
  const { autoSave, autoSaveMs } = useSettings.getState().settings.editor;
  const t = timerOf(id);
  window.clearTimeout(t.auto);
  if (autoSave !== "pause" || !isUnsaved(id)) return;
  t.auto = window.setTimeout(() => {
    const doc = docOf(id);
    if (isUnsaved(id) && doc && doc.disk === "same" && !doc.conflict && !doc.readOnly) void save(id);
  }, autoSaveMs);
}

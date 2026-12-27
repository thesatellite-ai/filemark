import type * as Api from "monaco-editor/editor";
import { useMemo } from "react";
import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { fileId as idOf } from "../../../shared/contract";
import { compareOfId, compareTabId, comparedFiles, pathOfId, type ComparePair } from "../../../shared/pages";
import { activeSide, focusSide, otherTabIds, useSplit } from "../split";
import { useWindow } from "../windowState";
import { addressOfId, edit, openDoc, useDocs } from "./docs";
import { openTabIds } from "./editing";
import { loadMonaco } from "./monaco/load";

/**
 * Compare tabs, like VS Code's: two files side by side with their
 * differences, or a file's text here against the disk's. The tab is an app
 * tab (shared/pages.ts) holding the pair, so it is kept with the session,
 * pinned, moved and put on the other side like any tab, and the same pair
 * always goes to its one tab. A file's side is the file's own text: typing
 * there is the file's unsaved text. The disk's text is read only.
 */

export interface CompareSide {
  /** Above the side: the file's path, and which text it is. */
  title: string;
  model: Api.editor.ITextModel;
  /** Made for this tab only (the disk's text): freed when the tab closes. */
  own: boolean;
}

/** What a compare tab shows: both sides, or why it can't. */
export type Compared = { left: CompareSide; right: CompareSide } | { missing: string };

export type CompareSideName = "left" | "right";

interface CompareState {
  /** Loaded compare tabs, by tab id. */
  views: Readonly<Record<string, Compared>>;
  /** The side typed in last, by tab id: ⌘S saves its file. */
  focused: Readonly<Record<string, CompareSideName>>;
}

export const useCompare = create<CompareState>(() => ({ views: {}, focused: {} }));

let afterClose: () => void = () => {};
/** Runs when a compare tab let go of its texts, so models only it used can be freed. */
export function whenCompareCloses(listener: () => void): void {
  afterClose = listener;
}

/** The compare tabs open on either side. */
const openCompares = (): string[] => [...openTabIds()].filter((id) => compareOfId(id) !== null);

/**
 * The files open compare tabs show, which keep their texts alive. `except`:
 * tabs about to close, whose files do not count.
 */
export function comparedIds(except: readonly string[] = []): string[] {
  const tabs = openCompares().filter((id) => !except.includes(id));
  // A tab that just closed still holds its texts until it let go of them (sweep).
  const held = except.length ? [] : Object.keys(useCompare.getState().views);
  return [...new Set([...tabs, ...held].flatMap((id) => comparedFiles(compareOfId(id)!)))];
}

const loading = new Set<string>();

function dispose(view: Compared | undefined): void {
  if (!view || "missing" in view) return;
  for (const side of [view.left, view.right]) if (side.own) side.model.dispose();
}

/** Lets go of compare tabs that are no longer open, after their views let go of the texts. */
export function sweepCompares(): void {
  const open = new Set(openCompares());
  const gone = Object.keys(useCompare.getState().views).filter((id) => !open.has(id));
  if (gone.length === 0) return;
  setTimeout(() => {
    const { views, focused } = useCompare.getState();
    const left = gone.filter((id) => !openCompares().includes(id) && views[id]);
    if (left.length === 0) return;
    const nextViews = { ...views };
    const nextFocused = { ...focused };
    for (const id of left) {
      dispose(nextViews[id]);
      delete nextViews[id];
      delete nextFocused[id];
    }
    useCompare.setState({ views: nextViews, focused: nextFocused });
    afterClose();
  }, 0);
}

const pathOf = (id: string): string => useLibrary.getState().files[id]?.path ?? pathOfId(id);

const gone = (id: string): string => `${pathOf(id)} is not in the project any more, or can't be read, so there is nothing to compare.`;

const openText = (id: string): Promise<Api.editor.ITextModel | null> => openDoc(id).catch(() => null);

/** The disk's text of a file, or null when it is not on disk. */
async function diskText(id: string): Promise<string | null> {
  const address = addressOfId(id);
  if (!address) return null;
  try {
    return (await edit({ cmd: "read", entry: address })).text;
  } catch {
    return null;
  }
}

const diskTitle = (id: string, onDisk: boolean): string => `${pathOf(id)} ${onDisk ? "on disk" : "(not on disk)"}`;

async function build(pair: ComparePair): Promise<Compared> {
  if (pair.left) {
    const [a, b] = await Promise.all([openText(pair.left), openText(pair.right)]);
    if (!a) return { missing: gone(pair.left) };
    if (!b) return { missing: gone(pair.right) };
    return { left: { title: pathOf(pair.left), model: a, own: false }, right: { title: pathOf(pair.right), model: b, own: false } };
  }
  const [monaco, model, disk] = await Promise.all([loadMonaco(), openText(pair.right), diskText(pair.right)]);
  if (!model) return { missing: gone(pair.right) };
  const diskModel = monaco.editor.createModel(disk ?? "", model.getLanguageId());
  return { left: { title: diskTitle(pair.right, disk !== null), model: diskModel, own: true }, right: { title: `${pathOf(pair.right)}, yours`, model, own: false } };
}

/** Reads the texts of a compare tab the first time it shows. */
export async function loadCompare(id: string): Promise<void> {
  const pair = compareOfId(id);
  if (!pair || useCompare.getState().views[id] || loading.has(id)) return;
  loading.add(id);
  try {
    const view = await build(pair);
    // Closed meanwhile: nothing keeps it.
    if (!openTabIds().has(id)) return dispose(view);
    useCompare.setState((s) => ({ views: { ...s.views, [id]: view } }));
  } finally {
    loading.delete(id);
  }
}

/**
 * Files with unsaved text, and the compare tabs (either side) with a file side
 * that has some: their tabs show the dot, as in VS Code. Closing such a tab
 * still asks nothing, as the text stays the file's.
 */
export function useUnsavedTabs(): ReadonlySet<string> {
  const unsaved = useDocs((s) => s.unsaved);
  const own = useLibrary((s) => s.openTabs);
  const split = useSplit((s) => s.split);
  return useMemo(() => {
    const tabs = [...own, ...(split?.other.tabs.map(idOf) ?? [])].filter((id) => {
      const pair = compareOfId(id);
      return pair !== null && comparedFiles(pair).some((file) => unsaved.has(file));
    });
    return tabs.length ? new Set([...unsaved, ...tabs]) : unsaved;
  }, [unsaved, own, split]);
}

/** A file is on disk again: compare tabs that said it was gone read it anew. */
function retryGone(fileId: string): void {
  const { views } = useCompare.getState();
  const stale = Object.keys(views).filter((id) => {
    const view = views[id];
    return view !== undefined && "missing" in view && comparedFiles(compareOfId(id)!).includes(fileId);
  });
  if (stale.length === 0) return;
  const next = { ...views };
  for (const id of stale) delete next[id];
  // A shown tab loads again when its view is gone (CompareTab); one not shown loads when it shows.
  useCompare.setState({ views: next });
  for (const id of stale) if (openTabIds().has(id)) void loadCompare(id);
}

/** The file changed on disk or came back: compare tabs show its text now. */
export async function compareDiskChanged(fileId: string): Promise<void> {
  retryGone(fileId);
  const id = compareTabId({ left: null, right: fileId });
  const view = useCompare.getState().views[id];
  if (!view || "missing" in view) return;
  const text = await diskText(fileId);
  if (view.left.model.isDisposed()) return;
  if (view.left.model.getValue() !== (text ?? "")) view.left.model.setValue(text ?? "");
  const title = diskTitle(fileId, text !== null);
  if (title !== view.left.title) useCompare.setState((s) => ({ views: { ...s.views, [id]: { ...view, left: { ...view.left, title } } } }));
}

export function setCompareFocus(id: string, side: CompareSideName): void {
  if (useCompare.getState().focused[id] !== side) useCompare.setState((s) => ({ focused: { ...s.focused, [id]: side } }));
}

/** On a compare tab: the file of the side typed in last (yours with the disk). Null on any other tab. */
export function focusedCompareFile(): string | null {
  const id = useLibrary.getState().activeFileId;
  const pair = compareOfId(id);
  if (!pair || !id) return null;
  return useCompare.getState().focused[id] === "left" && pair.left ? pair.left : pair.right;
}

/** Opens the pair's tab, or goes to it, here or on the other side. */
async function showCompare(pair: ComparePair): Promise<void> {
  const id = compareTabId(pair);
  if (!useLibrary.getState().openTabs.includes(id) && otherTabIds().includes(id)) focusSide(activeSide() === "left" ? "right" : "left");
  await useLibrary.getState().setActive(id);
}

/** The file's text as it is here (unsaved or not) against the disk's text now. */
export async function compareWithDisk(id: string): Promise<boolean> {
  if (!addressOfId(id) || !(await openText(id))) return false;
  await showCompare({ left: null, right: id });
  return true;
}

/** Two files of the project, each with its text as it is here. */
export async function compareFiles(left: string, right: string): Promise<boolean> {
  if (left === right) {
    useWindow.getState().notify("Pick two different files to compare.");
    return false;
  }
  const [a, b] = await Promise.all([openText(left), openText(right)]);
  if (!a || !b) return false;
  await showCompare({ left, right });
  return true;
}

import { create } from "zustand";
import { getRenderer } from "@/app/registry";
import { useLibrary, type LibraryFile } from "@/app/store";
import { fileId, type PaneSide } from "../../../shared/contract";
import { SETTINGS_FILE_ADDRESS } from "../../../shared/settingsAddress";
import { attempt, bridge } from "../bridge";
import { activeSide, isSwapping, useSplit } from "../split";
import { useDocs } from "./docs";

/**
 * Which tab shows its text for editing, per side: the same file can be edited
 * on one side and read on the other (edit with preview). Kept with the
 * project, so a reload or a restart shows the tabs as they were.
 */

const STORE_KEY = "editing";

export const useEditingState = create<{ keys: ReadonlySet<string> }>(() => ({ keys: new Set() }));

const keyOf = (side: PaneSide, id: string): string => `${side}\n${id}`;
const parse = (key: string): { side: PaneSide; id: string } => {
  const [side, ...rest] = key.split("\n");
  return { side: side as PaneSide, id: rest.join("\n") };
};

const SETTINGS_FILE_ID = fileId(SETTINGS_FILE_ADDRESS);

/** A file no page draws (code, plain text) always shows its text; so does settings.jsonc, which is opened to be changed. */
export function textOnlyIn(files: Readonly<Record<string, LibraryFile>>, id: string): boolean {
  if (id === SETTINGS_FILE_ID) return true;
  const file = files[id];
  return file !== undefined && getRenderer(file.ext) === null;
}

export const opensAsText = (id: string): boolean => textOnlyIn(useLibrary.getState().files, id);

/** A file gone from disk that still has unsaved text: no page can be drawn, so its text shows, to be saved again. */
export const goneWithText = (files: Readonly<Record<string, LibraryFile>>, unsaved: ReadonlySet<string>, id: string): boolean =>
  files[id]?.missing === true && unsaved.has(id);

export const isEditing = (id: string, side: PaneSide): boolean =>
  opensAsText(id) || goneWithText(useLibrary.getState().files, useDocs.getState().unsaved, id) || useEditingState.getState().keys.has(keyOf(side, id));

/** Is this tab editing on the side keys and commands act on. */
export const editingHere = (id: string | null): boolean => id !== null && isEditing(id, activeSide());

export function setEditing(id: string, side: PaneSide, on: boolean): void {
  const keys = new Set(useEditingState.getState().keys);
  if (on) keys.add(keyOf(side, id));
  else keys.delete(keyOf(side, id));
  useEditingState.setState({ keys });
  void attempt(bridge.storageSet("project", STORE_KEY, [...keys]));
}

/** The files each side has as tabs now. */
function tabsBySide(): Record<PaneSide, Set<string>> {
  const { split } = useSplit.getState();
  const own = new Set(useLibrary.getState().openTabs);
  if (!split) return { left: own, right: new Set() };
  const other = new Set(split.other.tabs.map(fileId));
  return split.side === "left" ? { left: own, right: other } : { left: other, right: own };
}

/** Every file open as a tab on either side. */
export function openTabIds(): Set<string> {
  const { left, right } = tabsBySide();
  return new Set([...left, ...right]);
}

/**
 * A tab that closed stops editing there. When the sides become one, the tabs
 * that join the left keep editing.
 */
function tidy(): void {
  const { keys } = useEditingState.getState();
  // Mid-swap the two stores disagree for a moment; the swap's last step tidies.
  if (keys.size === 0 || isSwapping()) return;
  const tabs = tabsBySide();
  const single = useSplit.getState().split === null;
  const next = new Set<string>();
  for (const key of keys) {
    const { side, id } = parse(key);
    const at: PaneSide = single ? "left" : side;
    if (tabs[at].has(id)) next.add(keyOf(at, id));
  }
  if (next.size === keys.size && [...next].every((k) => keys.has(k))) return;
  useEditingState.setState({ keys: next });
  void attempt(bridge.storageSet("project", STORE_KEY, [...next]));
}

/** Loads what was being edited and follows the tabs from then on. */
export async function keepEditingState(): Promise<void> {
  const stored = await attempt(bridge.storageGet("project", STORE_KEY));
  if (Array.isArray(stored)) useEditingState.setState({ keys: new Set(stored.filter((k): k is string => typeof k === "string")) });
  useLibrary.subscribe((now, before) => {
    if (now.openTabs !== before.openTabs) tidy();
  });
  useSplit.subscribe((now, before) => {
    if (now.split !== before.split) tidy();
  });
}

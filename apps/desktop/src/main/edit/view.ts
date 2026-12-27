import { KEPT_FOLDERS_KEY, SHOW_ALL_KEY } from "../../shared/shelfKeys";
import type { FolderView } from "../folderWatcher";
import type { AppState } from "../state";

/** Kept per project in its shelf, so closed projects remember it too. */
export function showsAll(state: AppState, projectId: string): boolean {
  return state.shelf(projectId).value[SHOW_ALL_KEY] === true;
}

export function setShowsAll(state: AppState, projectId: string, on: boolean): void {
  const shelf = state.shelf(projectId);
  if (on) shelf.value[SHOW_ALL_KEY] = true;
  else delete shelf.value[SHOW_ALL_KEY];
  shelf.save();
}

/** What a folder's watcher lists: all files or documents, plus folders made here. */
export function folderView(state: AppState, projectId: string, folderId: string): FolderView {
  const kept = state.shelf(projectId).value[KEPT_FOLDERS_KEY];
  const prefix = `${folderId}:`;
  const mine = Array.isArray(kept) ? kept.filter((k): k is string => typeof k === "string" && k.startsWith(prefix)).map((k) => k.slice(prefix.length)) : [];
  return { all: showsAll(state, projectId), kept: new Set(mine) };
}

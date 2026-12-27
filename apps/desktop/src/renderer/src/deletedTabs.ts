import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { fileId, type FileChange } from "../../shared/contract";
import { CLOSE_DELETED_AFTER_MS } from "../../shared/deletedTabs";
import { comparedFiles, compareOfId } from "../../shared/pages";
import { rememberOtherSide } from "./closedTabs";
import { isUnsaved } from "./editor/docs";
import { diskStateOf } from "./library";
import { closeOnOther, otherTabIds } from "./split";

/**
 * A file deleted on disk closes its tabs, as in VS Code with
 * `workbench.editor.closeOnFileDelete`: from Filemark, the command line,
 * Finder or a script. Here the shown group's tabs on both sides and the compare
 * tabs that show the file; the main process does the other groups.
 *
 * It waits first, so a file that is written again (many apps save that way,
 * and so does git checkout) keeps its tab. A tab whose file has unsaved text
 * stays, marked deleted: saving writes the file again. A folder that can't be
 * reached (a disk unplugged, the project folder moved) closes nothing. A file
 * Filemark is renaming waits until the tab follows it.
 */

const waiting = new Map<string, number>();

/** The watcher's news: removed files are looked at again after the wait. */
export function filesDeleted(changes: readonly FileChange[]): void {
  for (const change of changes) if (change.type === "removed") later(fileId(change));
}

function later(id: string): void {
  window.clearTimeout(waiting.get(id));
  waiting.set(id, window.setTimeout(() => {
    waiting.delete(id);
    void settle(id);
  }, CLOSE_DELETED_AFTER_MS));
}

/** The tabs on either side that show this file: its own and compare tabs with it. */
function tabsOf(id: string, tabs: readonly string[]): string[] {
  return tabs.filter((tab) => {
    if (tab === id) return true;
    const pair = compareOfId(tab);
    return pair !== null && comparedFiles(pair).includes(id);
  });
}

async function settle(id: string): Promise<void> {
  if (!useSettings.getState().settings.sidebar.closeDeletedTabs) return;
  const state = diskStateOf(id);
  if (state === "moving") return later(id);
  if (state !== "gone" || isUnsaved(id)) return;
  const other = otherTabIds();
  const there = tabsOf(id, other);
  // Remembered first, at their place, so "Reopen closed tab" brings them back on that side.
  rememberOtherSide(there.map((tab) => ({ id: tab, index: other.indexOf(tab) })));
  closeOnOther(there);
  // One by one through the store, so "Reopen closed tab" brings them back.
  for (const tab of tabsOf(id, useLibrary.getState().openTabs)) await useLibrary.getState().closeTab(tab);
}

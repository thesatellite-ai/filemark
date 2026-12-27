import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { fileId } from "../../shared/contract";
import { rekey, type AddressMove } from "../../shared/rekey";
import { changesOfId } from "../../shared/pages";
import { READ_KEY } from "../../shared/shelfKeys";
import { allRead, isReadState, isUnread, type ReadState } from "../../shared/unread";
import { bridge } from "./bridge";
import { filesOnDisk } from "./library";
import { otherShownId, useSplit } from "./split";

/**
 * Dots on files that changed since they were last read. A shown file (on
 * either side), or one whose changes are shown, is being read, so it never gets
 * one, even while it changes.
 */

export const useUnread = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));

let state: ReadState | null = null;

const save = (): Promise<void> => bridge.storageSet("project", READ_KEY, state);

function refresh(): void {
  if (!state) return;
  const { files, activeFileId } = useLibrary.getState();
  const shown = new Set([activeFileId, otherShownId()].map((id) => changesOfId(id) ?? id));
  const ids = new Set<string>();
  let read = false;
  for (const entry of filesOnDisk()) {
    if (!isUnread(entry, state)) continue;
    const id = fileId(entry);
    if (shown.has(id)) {
      state.read[id] = entry.mtimeMs;
      read = true;
    } else if (files[id]) ids.add(id);
  }
  if (read) void save();
  const before = useUnread.getState().ids;
  if (ids.size !== before.size || [...ids].some((id) => !before.has(id))) useUnread.setState({ ids });
}

/** Loads what was read, then follows the files and the shown one. A project
 *  seen for the first time starts with nothing unread. */
export async function watchUnread(): Promise<void> {
  const stored = await bridge.storageGet("project", READ_KEY);
  state = isReadState(stored) ? stored : { since: Date.now(), read: {} };
  if (!isReadState(stored)) await save();
  refresh();
  useLibrary.subscribe((now, before) => {
    if (now.files !== before.files || now.activeFileId !== before.activeFileId) refresh();
  });
  useSplit.subscribe((now, before) => {
    if (now.split?.other.active !== before.split?.other.active) refresh();
  });
}

/** What was read stays read under the new name; the main process moved the stored copy. */
export function followUnread(moves: AddressMove[]): void {
  if (!state) return;
  state = rekey(state, moves);
  refresh();
}

/** Marks files as read; null marks all of them. */
export async function markRead(ids: readonly string[] | null): Promise<void> {
  if (!state) return;
  if (ids === null) state = allRead(filesOnDisk());
  else {
    const wanted = new Set(ids);
    for (const entry of filesOnDisk()) if (wanted.has(fileId(entry))) state.read[fileId(entry)] = entry.mtimeMs;
  }
  await save();
  refresh();
}

/** Filemark wrote the file itself (a save): it is read as it is now. */
export function readAt(id: string, mtimeMs: number): void {
  if (!state) return;
  state.read[id] = mtimeMs;
  void save();
  refresh();
}

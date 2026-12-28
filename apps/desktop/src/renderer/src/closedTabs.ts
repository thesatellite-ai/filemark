import { openFilesChanged } from "@filemark/core";
import { useLibrary } from "@/app/store";
import type { PaneSide } from "../../shared/contract";
import { appViewOfId, pathOfId } from "../../shared/pages";
import { moveId, type AddressMove } from "../../shared/rekey";
import { useGroups } from "./groupState";
import { diskStateOf } from "./library";
import { activeSide, focusSide, otherSideOf, otherTabIds, useSplit } from "./split";
import { useWindow } from "./windowState";

/** Tabs that were closed in this window, for "Reopen closed tab". They survive
 *  a reload of the window, not closing it. Each group has its own: reopening
 *  brings back the last tab closed in the group that is shown, so it never
 *  pulls a tab of another group into this one. */
interface ClosedTab {
  id: string;
  index: number;
  /** Left out by versions before groups, which only had Default. */
  group?: string;
  /** Closed on the side that was not active: it reopens there, while that side is open. */
  side?: PaneSide;
}

const KEY = "closedTabs";
const MAX = 50;
const closed: ClosedTab[] = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as ClosedTab[];
/** Tabs that leave because another group is shown, or move to another group,
 *  were not closed by the user. */
let quiet = false;

function keep(): void {
  closed.splice(0, closed.length - MAX);
  sessionStorage.setItem(KEY, JSON.stringify(closed));
}

/** Runs a change of the open tabs that is not "closing" them. */
export function quietly(change: () => void): void {
  quiet = true;
  try {
    change();
  } finally {
    quiet = false;
  }
}

export function rememberClosedTabs(): void {
  useLibrary.subscribe((now, before) => {
    if (now.openTabs === before.openTabs || quiet) return;
    const open = new Set(now.openTabs);
    const { current } = useGroups.getState();
    const gone = before.openTabs.flatMap((id, index) => (!open.has(id) && (now.files[id] || appViewOfId(id)) ? [{ id, index, group: current }] : []));
    if (gone.length === 0) return;
    closed.push(...gone);
    keep();
  });
}

/** Tells the viewers which files are open in a tab, on either side, whenever
 *  that changes: they drop what they keep for the others (the finished read
 *  of a long file, BIG_FILES.md "Kept reads"). */
export function tellOpenFiles(): void {
  let last = "";
  const tell = (): void => {
    const ids = [...new Set([...useLibrary.getState().openTabs, ...otherTabIds()])];
    const key = ids.join("\n");
    if (key === last) return;
    last = key;
    openFilesChanged(ids);
  };
  useLibrary.subscribe((now, before) => now.openTabs !== before.openTabs && tell());
  useSplit.subscribe(tell);
}

/** Tabs the window closed on the side that is not active (their file was
 *  deleted), so "Reopen closed tab" brings them back there too. */
export function rememberOtherSide(tabs: readonly { id: string; index: number }[]): void {
  const side = otherSideOf(activeSide());
  const { current } = useGroups.getState();
  closed.push(...tabs.map((t) => ({ ...t, group: current, side })));
  keep();
}

/** Closed tabs of files Filemark renamed or moved reopen under the new name. */
export function followClosedTabs(moves: AddressMove[]): void {
  for (const tab of closed) tab.id = moveId(tab.id, moves);
  keep();
}

/** The last tab closed in this group that is not open again. */
function last(): ClosedTab | undefined {
  const open = new Set([...useLibrary.getState().openTabs, ...otherTabIds()]);
  const { current } = useGroups.getState();
  return closed.filter(({ id, group = "default" }) => group === current && !open.has(id)).at(-1);
}

export const canReopenTab = (): boolean => last() !== undefined;

/**
 * Opens the last closed tab again. A file deleted since is not opened: it is
 * taken off the list, and the answer says why. Null when it opened.
 */
export async function reopenTab(): Promise<string | null> {
  const tab = last();
  if (!tab) return null;
  closed.splice(closed.lastIndexOf(tab), 1);
  keep();
  const file = useLibrary.getState().files[tab.id];
  if (!appViewOfId(tab.id) && (!file || file.missing || diskStateOf(tab.id) === "gone")) {
    const problem = `${pathOfId(tab.id)} is not on disk any more, so its tab can't be reopened.`;
    useWindow.getState().notify(problem);
    return problem;
  }
  // On the side it was closed on, or the only side left.
  if (tab.side && useSplit.getState().split && tab.side !== activeSide()) focusSide(tab.side);
  await useLibrary.getState().setActive(tab.id);
  const { openTabs, reorderTabs } = useLibrary.getState();
  const next = openTabs[tab.index];
  if (next && next !== tab.id) reorderTabs(tab.id, next, "before");
  return null;
}

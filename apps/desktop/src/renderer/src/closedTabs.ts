import { useLibrary } from "@/app/store";
import { appViewOfId } from "../../shared/pages";
import { moveId, type AddressMove } from "../../shared/rekey";
import { useGroups } from "./groupState";

/** Tabs that were closed in this window, for "Reopen closed tab". They survive
 *  a reload of the window, not closing it. Each group has its own: reopening
 *  brings back the last tab closed in the group that is shown, so it never
 *  pulls a tab of another group into this one. */
interface ClosedTab {
  id: string;
  index: number;
  /** Left out by versions before groups, which only had Default. */
  group?: string;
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

/** Closed tabs of files Filemark renamed or moved reopen under the new name. */
export function followClosedTabs(moves: AddressMove[]): void {
  for (const tab of closed) tab.id = moveId(tab.id, moves);
  keep();
}

/** The last tab closed in this group that can still be opened. */
function last(): ClosedTab | undefined {
  const { files, openTabs } = useLibrary.getState();
  const { current } = useGroups.getState();
  return closed.filter(({ id, group = "default" }) => group === current && (files[id] || appViewOfId(id)) && !openTabs.includes(id)).at(-1);
}

export const canReopenTab = (): boolean => last() !== undefined;

export async function reopenTab(): Promise<void> {
  const tab = last();
  if (!tab) return;
  closed.splice(closed.lastIndexOf(tab), 1);
  keep();
  await useLibrary.getState().setActive(tab.id);
  const { openTabs, reorderTabs } = useLibrary.getState();
  const next = openTabs[tab.index];
  if (next && next !== tab.id) reorderTabs(tab.id, next, "before");
}

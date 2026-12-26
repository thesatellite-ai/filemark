import { useLibrary } from "@/app/store";

/** Tabs that were closed in this window, for "Reopen closed tab". They survive
 *  a reload of the window, not closing it. */
interface ClosedTab {
  id: string;
  index: number;
}

const KEY = "closedTabs";
const MAX = 50;
const closed: ClosedTab[] = JSON.parse(sessionStorage.getItem(KEY) ?? "[]") as ClosedTab[];

function keep(): void {
  closed.splice(0, closed.length - MAX);
  sessionStorage.setItem(KEY, JSON.stringify(closed));
}

export function rememberClosedTabs(): void {
  useLibrary.subscribe((now, before) => {
    if (now.openTabs === before.openTabs) return;
    const open = new Set(now.openTabs);
    const gone = before.openTabs.flatMap((id, index) => (!open.has(id) && now.files[id] ? [{ id, index }] : []));
    if (gone.length === 0) return;
    closed.push(...gone);
    keep();
  });
}

/** The last closed tab that can still be opened. */
function last(): ClosedTab | undefined {
  const { files, openTabs } = useLibrary.getState();
  return closed.filter(({ id }) => files[id] && !openTabs.includes(id)).at(-1);
}

export const canReopenTab = (): boolean => last() !== undefined;

export async function reopenTab(): Promise<void> {
  const tab = last();
  if (!tab) return;
  closed.splice(closed.lastIndexOf(tab));
  keep();
  await useLibrary.getState().setActive(tab.id);
  const { openTabs, reorderTabs } = useLibrary.getState();
  const next = openTabs[tab.index];
  if (next && next !== tab.id) reorderTabs(tab.id, next, "before");
}

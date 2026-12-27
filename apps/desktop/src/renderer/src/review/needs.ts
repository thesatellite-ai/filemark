import { create } from "zustand";
import type { FileAddress } from "../../../shared/contract";
import type { NeedRow } from "../../../shared/requests/review";
import { attempt, bridge } from "../bridge";

/** "Needs you": the count for the top bar, and the rows while the page shows. */
export const useNeeds = create<{ count: number; rows: NeedRow[] | null; looking: boolean }>(() => ({ count: 0, rows: null, looking: false }));

/** `look`: also reads the disk of projects without a window. */
export async function loadNeeds(look: boolean): Promise<void> {
  if (look) useNeeds.setState({ looking: true });
  const rows = await attempt(bridge.review({ cmd: "needs", look }));
  if (rows) useNeeds.setState({ rows, count: rows.length });
  if (look) useNeeds.setState({ looking: false });
}

/** For the top bar, at the start: from what is kept, so the disk is not read. */
export async function countNeeds(): Promise<void> {
  const rows = await bridge.review({ cmd: "needs", look: false }).catch(() => null);
  if (rows) useNeeds.setState({ count: rows.length });
}

/** The main process counted again. The rows are read only where they show. */
export function needsChanged(count: number): void {
  const { rows } = useNeeds.getState();
  useNeeds.setState({ count });
  if (rows) void loadNeeds(false);
}

export const forgetRows = (): void => useNeeds.setState({ rows: null });

export const openNeed = (row: NeedRow, file: FileAddress | null): Promise<unknown> => attempt(bridge.review({ cmd: "needs-open", row: row.id, file }));

/** Null clears the list. Nothing is accepted or answered by it. */
export async function clearNeed(row: string | null): Promise<void> {
  if (await attempt(bridge.review({ cmd: "needs-clear", row }))) await loadNeeds(false);
}

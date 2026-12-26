import { create } from "zustand";

/**
 * The tab being dragged. Both tab strips and both documents of side by side
 * read it, so a tab can be dropped on the other side. `fromPane`: it comes
 * from the side that is not active.
 */
export const useTabDrag = create<{ id: string | null; fromPane: boolean }>(() => ({ id: null, fromPane: false }));

export const startTabDrag = (id: string, fromPane: boolean): void => useTabDrag.setState({ id, fromPane });
export const endTabDrag = (): void => useTabDrag.setState({ id: null, fromPane: false });

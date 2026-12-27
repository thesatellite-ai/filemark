import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Who a write on disk counts for. Unset: the user, in a window. `outside`: the
 * command line, so it shows as a change like any other program's. `settling`:
 * an accept, reject or undo, which keeps the books itself.
 */
export type Writer = "outside" | "settling";

const writer = new AsyncLocalStorage<Writer>();

export const writtenBy = (): Writer | undefined => writer.getStore();
export const asWriter = <T>(who: Writer, work: () => Promise<T>): Promise<T> => writer.run(who, work);

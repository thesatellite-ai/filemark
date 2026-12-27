import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Who a write on disk counts for. Unset: the user, in a window. `command`: a
 * Filemark command, the user's own change too, but an open editor takes the
 * new text. `outside`: a command while a review is open in the project, so an
 * agent's edit shows as a change to review like any other program's.
 * `settling`: an accept, reject or undo, which keeps the books itself.
 */
export type Writer = "command" | "outside" | "settling";

/** Writes that leave the review's books alone: the change shows as another program's, or is settled already. */
export const keepsOwnBooks = (): boolean => {
  const who = writer.getStore();
  return who === "outside" || who === "settling";
};

const writer = new AsyncLocalStorage<Writer>();

export const writtenBy = (): Writer | undefined => writer.getStore();
export const asWriter = <T>(who: Writer, work: () => Promise<T>): Promise<T> => writer.run(who, work);

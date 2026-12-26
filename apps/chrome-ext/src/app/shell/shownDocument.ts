import { createContext } from "react";

/** The viewer tells the scroll box which document it draws, in the same frame,
 *  so the box puts that document at its place before anything is painted.
 *  null: no document (welcome page, a missing file, an error). */
export const ShownDocument = createContext<(id: string | null) => void>(() => {});

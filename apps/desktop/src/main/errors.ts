import type { CliErrorCode } from "../shared/contract";

/** A problem the user can understand and act on. */
export class UserError extends Error {
  constructor(
    readonly code: CliErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** Notes a command gives with its answer, such as the files it skipped. */
const answerNotes = new WeakMap<object, string[]>();

/** Gives `notes` with the answer `data`: printed as "Note: …" lines, and as
 *  `notes` in --json. */
export function withNotes<T extends object>(data: T, notes: string[]): T {
  if (notes.length) answerNotes.set(data, notes);
  return data;
}

export const notesOf = (data: unknown): string[] => (typeof data === "object" && data !== null ? (answerNotes.get(data) ?? []) : []);

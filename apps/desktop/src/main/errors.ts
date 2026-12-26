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

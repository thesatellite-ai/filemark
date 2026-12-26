import type { CliErrorCode } from "../../../shared/contract";

/** One handler per question of an area. Throw a RequestError for an answer the
 *  user can act on; any other error is passed on as `internal`. */
export type Handlers<R extends { ask: string }> = {
  [K in R["ask"]]: (request: Extract<R, { ask: K }>) => unknown;
};

/** A problem the command line prints as it is, with its code. */
export class RequestError extends Error {
  constructor(
    readonly code: CliErrorCode,
    message: string,
  ) {
    super(message);
  }
}

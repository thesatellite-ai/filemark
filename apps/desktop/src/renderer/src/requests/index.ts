import type { CliResponse, WindowRequest } from "../../../shared/contract";
import { bridge } from "../bridge";
import { contentRequests } from "./content";
import { coreRequests } from "./core";
import { findRequests } from "./find";
import { groupsRequests } from "./groups";
import { imagesRequests } from "./images";
import { linksRequests } from "./links";
import { editRequests } from "./edit";
import { uiRequests } from "./ui";
import { RequestError, type Handlers } from "./handlers";

const handlers: Handlers<WindowRequest> = { ...coreRequests, ...groupsRequests, ...contentRequests, ...findRequests, ...linksRequests, ...editRequests, ...imagesRequests, ...uiRequests };

/** Answers a question from the main process; see `request` in the contract. */
export async function answerRequest(id: number, request: WindowRequest): Promise<void> {
  let response: CliResponse;
  try {
    const handler = Object.hasOwn(handlers, request.ask) ? handlers[request.ask] : undefined;
    if (!handler) throw new RequestError("not_supported", "This window does not know that question. Reload it: filemark window reload");
    response = { ok: true, data: (await (handler as (r: WindowRequest) => unknown)(request)) ?? null };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    response = { ok: false, error: { code: err instanceof RequestError ? err.code : "internal", message } };
  }
  bridge.answerRequest(id, response);
}

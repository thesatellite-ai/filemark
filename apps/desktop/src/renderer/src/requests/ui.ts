import type { UiWindowRequest } from "../../../shared/requests/ui";
import * as actions from "../ui/actions";
import { numberFrom } from "../ui/refs";
import { takeSnapshot } from "../ui/snapshot";
import type { Handlers } from "./handlers";

/** `filemark ui`: the page as text, and the page's half of using it (ui/). */
export const uiRequests: Handlers<UiWindowRequest> = {
  "ui.snapshot"(r) {
    numberFrom(r);
    return takeSnapshot(r);
  },
  "ui.state": actions.state,
  "ui.begin": actions.begin,
  "ui.aim": actions.aim,
  "ui.focus": actions.focus,
  "ui.fill": actions.fill,
  "ui.typed": actions.typed,
  "ui.select": actions.select,
  "ui.scroll": actions.scroll,
  "ui.key-used": actions.keyUsed,
  "ui.finish": actions.finish,
  "ui.look": actions.look,
  "ui.box": actions.box,
};

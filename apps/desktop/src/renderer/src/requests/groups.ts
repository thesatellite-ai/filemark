import type { GroupWindowRequest } from "../../../shared/requests/groups";
import { applyTabOp, TabOpError } from "../../../shared/tabOps";
import { canReopenTab, reopenTab } from "../closedTabs";
import { useGroups } from "../groupState";
import { saveSession, showTabs, shownTabs } from "../library";
import { fileId } from "../../../shared/contract";
import { useSplit } from "../split";
import { markRead } from "../unread";
import { RequestError, type Handlers } from "./handlers";

/** Tab changes from the command line, done on what the window shows and saved
 *  before the answer, so the command reports the state after it. */
export const groupsRequests: Handlers<GroupWindowRequest> = {
  async "tabs.keep-preview"() {
    const { preview } = shownTabs();
    if (preview) showTabs(applyTabOp(shownTabs(), { kind: "keep", file: preview }), { remember: false });
    const split = useSplit.getState().split;
    if (split?.other.preview) useSplit.setState({ split: { ...split, other: { ...split.other, preview: null } } });
    await saveSession();
    return null;
  },

  async "tabs.change"({ group, op, remember }) {
    if (group !== useGroups.getState().current) throw new RequestError("invalid", "The window shows another group now. Try again.");
    let next;
    try {
      next = applyTabOp(shownTabs(), op);
    } catch (err) {
      if (err instanceof TabOpError) throw new RequestError(op.kind === "move" ? "invalid" : "not_found", err.message);
      throw err;
    }
    showTabs(next, { remember });
    await saveSession();
    return null;
  },

  async "tab.reopen"() {
    if (!canReopenTab()) throw new RequestError("not_found", "No closed tab to reopen in this group. Closed tabs are kept while the window is open.");
    const problem = await reopenTab();
    if (problem) throw new RequestError("not_found", problem);
    await saveSession();
    return null;
  },

  async "read.mark"({ files }) {
    await markRead(files && files.map(fileId));
    return null;
  },
};

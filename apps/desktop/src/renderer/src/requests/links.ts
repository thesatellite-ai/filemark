import type { HistoryStep, LinksWindowRequest } from "../../../shared/requests/links";
import { useGroups } from "../groupState";
import { canGo, go } from "../history";
import { addressOf, saveSession } from "../library";
import { useLibrary } from "@/app/store";
import { RequestError, type Handlers } from "./handlers";

export const linksRequests: Handlers<LinksWindowRequest> = {
  async "tab.history"({ step }): Promise<HistoryStep> {
    if (!(await go(step))) {
      throw new RequestError("not_found", `Nothing to go ${step < 0 ? "back" : "forward"} to in this tab group. The history starts when the window opens.`);
    }
    await saveSession();
    const { files, activeFileId } = useLibrary.getState();
    const { groups, current } = useGroups.getState();
    return { file: addressOf(files[activeFileId!]!), group: groups.find((g) => g.id === current)?.name ?? current, back: canGo(-1), forward: canGo(1) };
  },
};

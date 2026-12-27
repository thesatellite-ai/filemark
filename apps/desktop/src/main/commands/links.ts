import type { HistoryStep, LinksRequest } from "../../shared/requests/links";
import { checkLinks, fileLinks } from "../links";
import { updateLinksAfter } from "../linkMoves";
import type { Handlers } from "./handlers";

export const linksHandlers: Handlers<LinksRequest> = {
  "file.links": (r, c) => fileLinks(c, r.path, r.from),
  "links.check": (r, c) => checkLinks(c, c.find(r.project)),
  "links.update": (r, c) => updateLinksAfter(c, r.from, r.to, r.dryRun),
  async "tab.history"(r, c) {
    const project = c.find(r.project);
    const step = (await c.ask(project, { ask: "tab.history", step: r.step })) as HistoryStep;
    return { project: project.name, path: c.pathOf(project, step.file), group: step.group, back: step.back, forward: step.forward };
  },
};

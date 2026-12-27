import { fileId } from "../../shared/contract";
import type { ReviewRequest } from "../../shared/requests/review";
import { runCheck } from "../check";
import { UserError } from "../errors";
import { changedFiles, changesOf, decide, decideAll, decidedOf, look, undoDecided } from "../review/changes";
import { clearNeeds, lookEverywhere, needsRows } from "../review/needs";
import { endReview, listReviews, notesOf, replyToNote, requestReview, resolveNote, reviewStatus, waitForReview } from "../review/reviews";
import type { Handlers } from "./handlers";

/** `review`, `changes`, `check` and `needs`. Each looks at the disk first, so it also knows the edit made a moment ago. */
export const reviewHandlers: Handlers<ReviewRequest> = {
  "review.request": (r, c) => requestReview(c, r.paths, r.message),
  "review.list": (r, c) => listReviews(c, r.project === null ? c.state.projects : [c.find(r.project)], r.all),
  "review.status": (r, c) => reviewStatus(c, r.id),
  "review.wait": (r, c) => waitForReview(c, r.id, r.timeoutMs),
  "review.done": (r, c) => endReview(c, r.id, "done", r.answer),
  "review.cancel": (r, c) => endReview(c, r.id, "canceled", ""),
  "review.notes": (r, c) => notesOf(c, r.path),
  "review.reply": (r, c) => replyToNote(c, r.note, r.text, r.resolve),
  "review.resolve": (r, c) => resolveNote(c, r.note, r.on),

  async "changes.list"(r, c) {
    const project = c.find(r.project);
    await look(c, project, true);
    if (r.rejected) return { project: project.name, rejected: decidedOf(c, project).filter((d) => d.action === "rejected" && !d.undone) };
    return { project: project.name, files: changedFiles(c, project) };
  },
  async "changes.show"(r, c) {
    const { project, address } = c.locate(r.path);
    await look(c, project, true);
    const found = await changesOf(c, project, address);
    return found ?? { path: r.path, file: address, project: project.name, kind: null, at: null, together: null, pieces: [], why: null, decided: decidedOf(c, project, fileId(address)) };
  },
  async "changes.decide"(r, c) {
    if (r.path === null) {
      const project = c.find(r.project);
      await look(c, project, true);
      return { project: project.name, ...(await decideAll(c, project, r.action)) };
    }
    const { project, address } = c.locate(r.path);
    await look(c, project, true);
    return { project: project.name, files: [await decide(c, project, address, r.action, r.pieces)], failed: [] };
  },
  async "changes.undo"(r, c) {
    const project = c.find(r.project);
    return { project: project.name, ...(await undoDecided(c, project, r.id)) };
  },

  async "check.run"(r, c) {
    if (r.path === null) return runCheck(c, c.find(r.project ?? ""), null);
    return runCheck(c, checkProject(r.path, r.project, c), r.path);
  },
  async "needs.list"(_r, c) {
    await lookEverywhere(c);
    return needsRows(c);
  },
  async "needs.clear"(r, c) {
    await lookEverywhere(c);
    return clearNeeds(c, r.row);
  },
};

function checkProject(path: string, key: string | null, c: Parameters<Handlers<ReviewRequest>["check.run"]>[1]) {
  if (key !== null) return c.find(key);
  // A project's own folder is in no project as a file, but it names one.
  const own = c.state.projects.find((p) => p.folders.some((f) => f.path === path || path.startsWith(`${f.path}/`)));
  if (own) return own;
  throw new UserError("not_found", c.namedProject(path) ?? `No project contains ${path}. Add its folder first: filemark project add FOLDER --no-open`);
}

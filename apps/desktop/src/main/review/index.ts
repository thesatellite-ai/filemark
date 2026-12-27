import { fileId, type Project } from "../../shared/contract";
import type { ReviewCall, ReviewCallAnswer } from "../../shared/requests/review";
import { runCheck } from "../check";
import { openFile } from "../commands/core";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { log } from "../log";
import { placeOf } from "../edit/places";
import { changesOf, decide, decidedOf, look, undoDecided } from "./changes";
import { onReviewChange } from "./events";
import { clearNeeds, lookEverywhere, needsRows } from "./needs";
import { endReview, fileReview, resolveNote, saveNotes } from "./reviews";

/** After a change on disk, so a burst of edits is looked at once. */
const LOOK_AFTER_MS = 250;
/** After a window opened: its own work comes first. */
const LOOK_FIRST_MS = 1500;
const TELL_MS = 80;

export interface ReviewWatch {
  /** A window shows this project now, or its folders changed. */
  opened(project: Project): void;
  close(): void;
}

/** Watches open projects and tells the windows. Holds nothing up: it only reads. */
export function startReview(c: CommandContext): ReviewWatch {
  const timers = new Map<string, NodeJS.Timeout>();
  const soon = (id: string, ms: number): void => {
    if (timers.has(id)) return;
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      const project = c.state.project(id);
      if (project && c.windows.isOpen(id)) look(c, project).catch((err: unknown) => log("error", `Looking for changes in ${project.name} failed`, err));
    }, ms));
  };
  const listen = (id: string): void => soon(id, LOOK_AFTER_MS);
  c.windows.fileListeners.add(listen);

  const changed = new Set<string>();
  let telling: NodeJS.Timeout | null = null;
  const stop = onReviewChange((id) => {
    changed.add(id);
    telling ??= setTimeout(() => {
      telling = null;
      for (const p of changed) c.windows.forProject(p)?.send({ type: "review-changed" });
      changed.clear();
      c.windows.broadcast({ type: "needs-changed", count: needsRows(c).length });
    }, TELL_MS);
  });
  return {
    opened: (project) => soon(project.id, LOOK_FIRST_MS),
    close() {
      for (const t of timers.values()) clearTimeout(t);
      if (telling) clearTimeout(telling);
      stop();
      c.windows.fileListeners.delete(listen);
    },
  };
}

/** A window's question about its own project; "Needs you" is about all of them. */
export async function reviewCall<C extends ReviewCall>(c: CommandContext, project: Project | null, call: C): Promise<ReviewCallAnswer[C["cmd"]]> {
  type Out = ReviewCallAnswer[C["cmd"]];
  if (call.cmd === "needs" || call.cmd === "needs-clear" || call.cmd === "needs-open") return (await needsCall(c, call)) as Out;
  if (!project) throw new UserError("invalid", "This window has no project.");
  // A page can only name files of its own project.
  const place = "file" in call && call.file ? placeOf(c, call.file, project) : null;
  // settings.jsonc is no document of the project.
  if (place?.appFile) return (call.cmd === "file" ? { notes: [], requests: [], changes: null } : call.cmd === "changes" ? { waiting: null, decided: [] } : null) as Out;
  switch (call.cmd) {
    case "file":
      return (await fileReview(c, project, call.file)) as Out;
    case "notes-save":
      return (saveNotes(c, project, call.file, call.notes), null) as Out;
    case "resolve":
      return (resolveNote(c, String(call.note), call.on === true, project), null) as Out;
    case "done":
      return (endReview(c, String(call.id), "done", String(call.answer), project), null) as Out;
    case "changes":
      return { waiting: await changesOf(c, project, call.file), decided: decidedOf(c, project, fileId(call.file)) } as Out;
    case "decide":
      return (await decide(c, project, call.file, call.action === "accept" ? "accept" : "reject", call.pieces.map(String))) as Out;
    case "undo":
      return (await undoDecided(c, project, call.id === null ? null : String(call.id))) as Out;
    case "check":
      return (await runCheck(c, project, place?.path ?? null)) as Out;
    default:
      throw new UserError("invalid", "Unknown review call.");
  }
}

async function needsCall(c: CommandContext, call: Extract<ReviewCall, { cmd: `needs${string}` }>): Promise<ReviewCallAnswer["needs" | "needs-clear" | "needs-open"]> {
  switch (call.cmd) {
    case "needs":
      if (call.look) await lookEverywhere(c);
      return needsRows(c);
    case "needs-clear":
      return clearNeeds(c, call.row);
    case "needs-open": {
      const row = needsRows(c).find((r) => r.id === call.row);
      const wanted = call.file && fileId(call.file);
      const file = row?.files.find((f) => wanted === null || fileId(f.file) === wanted);
      const owner = row && c.state.project(row.projectId);
      if (!file || !owner) throw new UserError("not_found", "This is not in the list any more.");
      const pieces = row.review ? null : (await changesOf(c, owner, file.file))?.pieces;
      // The user clicked it, so the file's window may come forward.
      await openFile(c, file.path, pieces?.[0] ? { line: pieces[0].line } : {}, true);
      return null;
    }
  }
}

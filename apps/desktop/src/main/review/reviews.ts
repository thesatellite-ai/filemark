import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { fileId, type FileAddress, type Project } from "../../shared/contract";
import type { FileReview, KeptNote, NoteDraft, ReviewInfo, ReviewNote, ReviewStatus } from "../../shared/requests/review";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { isRenderable } from "../fileRules";
import { changeCount } from "./changes";
import { changed, onReviewChange } from "./events";
import type { ReviewData, ReviewRecord } from "./store";

/** Review requests and the notes on files. Asking and answering never wait; only `waitFor` does. */

const MAX_FILES = 100;
/** Longer than any timer can be set at once. */
const LONGEST_TIMER_MS = 60 * 60 * 1000;

const iso = (at: number): string => new Date(at).toISOString();
const addressOf = (id: string): FileAddress => ({ folderId: id.slice(0, id.indexOf(":")), relPath: id.slice(id.indexOf(":") + 1) });

const dataOf = (c: CommandContext, project: Project): ReviewData => c.state.review(project.id).value;
function saved(c: CommandContext, project: Project): void {
  c.state.review(project.id).save();
  changed(project.id);
}

function infoOf(c: CommandContext, project: Project, r: ReviewRecord): ReviewInfo {
  return {
    id: r.id,
    project: project.name,
    state: r.state,
    message: r.message,
    answer: r.answer ?? "",
    at: iso(r.at),
    doneAt: r.doneAt ? iso(r.doneAt) : null,
    cleared: r.cleared === true,
    files: r.files.map((id) => {
      const file = addressOf(id);
      const path = c.pathOf(project, file) ?? file.relPath;
      return { path, file, there: statSync(path, { throwIfNoEntry: false })?.isFile() ?? false };
    }),
  };
}

function noteRow(c: CommandContext, project: Project, id: string, n: KeptNote): ReviewNote {
  const lines = /^(\d+)(?:\D+(\d+))?$/.exec(n.line);
  const line = lines ? Number(lines[1]) : null;
  const file = addressOf(id);
  return {
    id: n.id,
    path: c.pathOf(project, file) ?? file.relPath,
    heading: n.heading,
    line,
    lineEnd: lines?.[2] ? Number(lines[2]) : line,
    quote: n.quote.replace(/\s+/g, " ").trim(),
    text: n.text,
    resolved: n.resolved,
    replies: n.replies.map((r) => ({ text: r.text, at: iso(r.at) })),
  };
}

const notesIn = (c: CommandContext, project: Project, ids: readonly string[]): ReviewNote[] =>
  ids.flatMap((id) => (dataOf(c, project).notes[id] ?? []).map((n) => noteRow(c, project, id, n)));

function find(c: CommandContext, id: string, within?: Project): { project: Project; record: ReviewRecord } {
  for (const project of within ? [within] : c.state.projects) {
    const record = dataOf(c, project).requests.find((r) => r.id === id);
    if (record) return { project, record };
  }
  throw new UserError("not_found", `No review has the id ${id}. See: filemark review list --all`);
}

export function requestReview(c: CommandContext, paths: readonly string[], message: string): ReviewInfo {
  if (paths.length > MAX_FILES) throw new UserError("invalid", `One review takes up to ${MAX_FILES} files.`);
  const places = paths.map((path) => {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new UserError("not_found", `File not found: ${path}`);
    if (!isRenderable(path)) throw new UserError("not_supported", `Filemark can't show ${path}, so it can't be reviewed there.`);
    const place = c.locate(path);
    if (c.pathOf(place.project, place.address) === null) throw new UserError("not_supported", `${path} is no file of a project.`);
    return place;
  });
  const { project } = places[0]!;
  const other = places.findIndex((p) => p.project !== project);
  if (other > 0) throw new UserError("invalid", `${paths[0]} is in project "${project.name}" and ${paths[other]} in "${places[other]!.project.name}". Ask once per project.`);
  const record: ReviewRecord = { id: `r-${randomBytes(3).toString("hex")}`, files: [...new Set(places.map((p) => fileId(p.address)))], message: message.trim(), at: Date.now(), state: "open" };
  dataOf(c, project).requests.push(record);
  saved(c, project);
  return infoOf(c, project, record);
}

/** Newest first; only open ones unless `all`. */
export function listReviews(c: CommandContext, projects: readonly Project[], all: boolean): ReviewInfo[] {
  return projects
    .flatMap((p) => dataOf(c, p).requests.filter((r) => all || r.state === "open").map((r) => infoOf(c, p, r)))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export function reviewStatus(c: CommandContext, id: string): ReviewStatus {
  const { project, record } = find(c, id);
  return { ...infoOf(c, project, record), notes: notesIn(c, project, record.files) };
}

/** Until Done, a cancel or the time. The caller asked to wait; nothing else is held up. */
export async function waitForReview(c: CommandContext, id: string, timeoutMs: number): Promise<ReviewStatus> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const now = reviewStatus(c, id);
    if (now.state !== "open") return { ...now, timedOut: false };
    const left = until - Date.now();
    // With the app closed nobody can press Done, so there is nothing to wait for.
    if (left <= 0 || c.state.readOnly) return { ...now, timedOut: true };
    await new Promise<void>((done) => {
      const timer = setTimeout(end, Math.min(left, LONGEST_TIMER_MS));
      const stop = onReviewChange(end);
      function end(): void {
        clearTimeout(timer);
        stop();
        done();
      }
    });
  }
}

export function endReview(c: CommandContext, id: string, state: "done" | "canceled", answer: string, within?: Project): ReviewStatus {
  const { project, record } = find(c, id, within);
  if (record.state !== "open") throw new UserError("invalid", `Review ${id} is ${record.state} already.`);
  Object.assign(record, { state, doneAt: Date.now(), answer: answer.trim() });
  saved(c, project);
  return reviewStatus(c, id);
}

export function notesOf(c: CommandContext, path: string): ReviewNote[] {
  const { project, address } = c.locate(path);
  return notesIn(c, project, [fileId(address)]);
}

function changeNote(c: CommandContext, id: string, change: (n: KeptNote) => void, within?: Project): ReviewNote {
  for (const project of within ? [within] : c.state.projects) {
    for (const [file, notes] of Object.entries(dataOf(c, project).notes)) {
      const note = notes.find((n) => n.id === id);
      if (!note) continue;
      change(note);
      saved(c, project);
      return noteRow(c, project, file, note);
    }
  }
  throw new UserError("not_found", `No note has the id ${id}. The ids are in: filemark review status and filemark review notes FILE`);
}

export const replyToNote = (c: CommandContext, id: string, text: string, resolve: boolean): ReviewNote =>
  changeNote(c, id, (n) => {
    n.replies.push({ text, at: Date.now() });
    if (resolve) n.resolved = true;
  });

export const resolveNote = (c: CommandContext, id: string, on: boolean, within?: Project): ReviewNote => changeNote(c, id, (n) => void (n.resolved = on), within);

// ---- for a window ----

const isDraft = (n: unknown): n is NoteDraft => {
  const d = n as NoteDraft | null;
  return typeof d === "object" && d !== null && [d.id, d.quote, d.heading, d.line, d.text].every((v) => typeof v === "string") && typeof d.anchorIndex === "number";
};

/** The notes panel's list of a file. Replies and resolved marks stay as they are here. */
export function saveNotes(c: CommandContext, project: Project, address: FileAddress, notes: readonly NoteDraft[]): void {
  if (!Array.isArray(notes) || !notes.every(isDraft)) throw new UserError("invalid", "These are no notes.");
  const data = dataOf(c, project);
  const id = fileId(address);
  const old = data.notes[id] ?? [];
  const next = notes.map(({ id: note, quote, heading, line, anchorIndex, text }): KeptNote => {
    const was = old.find((n) => n.id === note);
    return { id: note, quote, heading, line, anchorIndex, text, at: was?.at ?? Date.now(), replies: was?.replies ?? [], resolved: was?.resolved ?? false };
  });
  if (JSON.stringify(next) === JSON.stringify(old)) return;
  if (next.length) data.notes[id] = next;
  else delete data.notes[id];
  saved(c, project);
}

export async function fileReview(c: CommandContext, project: Project, address: FileAddress): Promise<FileReview> {
  const id = fileId(address);
  const changes = await changeCount(c, project, address);
  const data = dataOf(c, project);
  return { notes: data.notes[id] ?? [], requests: data.requests.filter((r) => r.state === "open" && r.files.includes(id)).map((r) => infoOf(c, project, r)), changes };
}

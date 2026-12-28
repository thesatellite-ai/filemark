import type { FileAddress } from "../contract";

/**
 * Reviews, changes made outside Filemark, the document check and "Needs you".
 * An agent is never held up: its edits are on disk before any of this looks,
 * and only `review.wait` waits, because its caller asked to.
 */

/** A review note as it is kept: the notes panel's own fields, and what came after. */
export interface KeptNote {
  id: string;
  quote: string;
  heading: string;
  /** "42" or "42–45", empty when not known. */
  line: string;
  anchorIndex: number;
  text: string;
  at: number;
  replies: NoteReply[];
  resolved: boolean;
}

export interface NoteReply {
  text: string;
  at: number;
}

/** What a window sends back: main keeps the replies and the resolved mark. */
export type NoteDraft = Pick<KeptNote, "id" | "quote" | "heading" | "line" | "anchorIndex" | "text">;

/** open: not answered yet. done: the user pressed Done. canceled: taken back. */
export type ReviewState = "open" | "done" | "canceled";

/** One request for a review, with full paths, as the command line and windows get it. */
export interface ReviewInfo {
  id: string;
  project: string;
  state: ReviewState;
  message: string;
  /** What the user wrote with Done, or empty. */
  answer: string;
  at: string;
  doneAt: string | null;
  /** Taken out of "Needs you" without an answer. */
  cleared: boolean;
  files: { path: string; file: FileAddress; there: boolean }[];
}

export interface ReviewNote {
  id: string;
  path: string;
  heading: string;
  line: number | null;
  lineEnd: number | null;
  quote: string;
  text: string;
  resolved: boolean;
  replies: { text: string; at: string }[];
}

export interface ReviewStatus extends ReviewInfo {
  notes: ReviewNote[];
  /** Only from `review.wait`: the time was up before Done. */
  timedOut?: boolean;
}

export type ChangeKind = "changed" | "added" | "removed";

/** One piece of a change: lines taken out, and what stands there now. */
export interface ChangePiece {
  /** The same for the same piece, also when lines above it move. */
  id: string;
  heading: string;
  /** Where it is in the file now, from 1. */
  line: number;
  /** Where it was in the text before. */
  oldLine: number;
  before: string[];
  after: string[];
}

/** What was decided about pieces: how a rejected one is told to its writer. */
export interface DecidedInfo {
  id: string;
  action: "accepted" | "rejected";
  path: string;
  at: string;
  undone: boolean;
  /** False when the texts are no longer kept. */
  canUndo: boolean;
  pieces: { line: number; before: string[]; after: string[] }[];
}

export interface ChangedFile {
  path: string;
  file: FileAddress;
  project: string;
  kind: ChangeKind;
  /** The last change seen. */
  at: string;
  /** Changed together with many others, so it was not read yet. */
  together: number | null;
}

export interface FileChanges extends ChangedFile {
  /** Null: there is a change, but no earlier text to compare with; `why` says so. */
  pieces: ChangePiece[] | null;
  why: string | null;
  decided: DecidedInfo[];
}

export interface DecideAnswer {
  path: string;
  action: "accepted" | "rejected";
  /** Pieces done. */
  done: number;
  /** Asked for, but not there any more. */
  missing: string[];
  /** Pieces still waiting. */
  left: number;
  /** For undo. Null when nothing was done. */
  id: string | null;
}

/** An accept or a reject that was taken back. */
export interface UndoneDecision {
  path: string;
  /** What was taken back. */
  action: "accepted" | "rejected";
  id: string;
  /** How many pieces it was about. */
  pieces: number;
  /** What happened to the file on disk: after an accept nothing, after a
   *  reject the changed text is there again, or the file is gone again. */
  file: "unchanged" | "written" | "trashed";
  /** The change is in the list of waiting ones again. */
  waiting: boolean;
}

export type CheckRule = "link" | "heading" | "picture" | "diagram" | "block" | "code" | "table" | "frontmatter" | "task";

export interface CheckProblem {
  path: string;
  file: FileAddress;
  line: number;
  rule: CheckRule;
  message: string;
}

export interface CheckAnswer {
  project: string;
  documents: number;
  diagrams: number;
  problemCount: number;
  problems: CheckProblem[];
  /** Documents not read, each with why (over the size limit, readLimit.ts). */
  skipped: { path: string; reason: string }[];
}

export interface NeedRow {
  /** For `needs clear`. */
  id: string;
  /** The same row in a few letters, for people; `needs clear` takes it too. */
  short: string;
  projectId: string;
  project: string;
  kind: "review" | "changed" | "added" | "together";
  reason: string;
  at: string;
  /** For a review: the request. */
  review: string | null;
  files: { path: string; file: FileAddress }[];
  /** How many files; more than `files` when many changed together. */
  count: number;
}

/** From the command line. */
export type ReviewRequest =
  | { cmd: "review.request"; paths: string[]; message: string }
  /** `project` null: every project. */
  | { cmd: "review.list"; project: string | null; all: boolean }
  | { cmd: "review.status"; id: string }
  | { cmd: "review.wait"; id: string; timeoutMs: number }
  | { cmd: "review.done"; id: string; answer: string }
  | { cmd: "review.cancel"; id: string }
  | { cmd: "review.notes"; path: string }
  | { cmd: "review.reply"; note: string; text: string; resolve: boolean }
  | { cmd: "review.resolve"; note: string; on: boolean }
  | { cmd: "changes.list"; project: string; rejected: boolean }
  | { cmd: "changes.show"; path: string }
  /** `path` null: every waiting change of the project. `pieces` empty: the whole file. */
  | { cmd: "changes.decide"; action: "accept" | "reject"; project: string; path: string | null; pieces: string[] }
  | { cmd: "changes.undo"; project: string; id: string | null }
  /** `path` null: the whole project. */
  | { cmd: "check.run"; project: string | null; path: string | null }
  | { cmd: "needs.list" }
  /** `row` is an id (long or short), a review id or a path; null: everything. */
  | { cmd: "needs.clear"; row: string | null };

/** From a window, always about its own project, but "Needs you" is about all. */
export type ReviewCall =
  | { cmd: "file"; file: FileAddress }
  | { cmd: "notes-save"; file: FileAddress; notes: NoteDraft[] }
  | { cmd: "resolve"; note: string; on: boolean }
  | { cmd: "done"; id: string; answer: string }
  | { cmd: "changes"; file: FileAddress }
  | { cmd: "decide"; file: FileAddress; action: "accept" | "reject"; pieces: string[] }
  | { cmd: "undo"; id: string | null }
  | { cmd: "check"; file: FileAddress | null }
  | { cmd: "needs"; look: boolean }
  | { cmd: "needs-clear"; row: string | null }
  | { cmd: "needs-open"; row: string; file: FileAddress | null };

export interface FileReview {
  notes: KeptNote[];
  /** Open requests that name this file. */
  requests: ReviewInfo[];
  /** Waiting pieces; null when the file has no change. `count` null: not known. */
  changes: { kind: ChangeKind; count: number | null } | null;
}

export interface ReviewCallAnswer {
  file: FileReview;
  "notes-save": null;
  resolve: null;
  done: null;
  /** `waiting` null: nothing waits. What was decided stays, to take it back. */
  changes: { waiting: FileChanges | null; decided: DecidedInfo[] };
  decide: DecideAnswer;
  undo: UndoneDecision;
  check: CheckAnswer;
  needs: NeedRow[];
  "needs-clear": { cleared: number };
  "needs-open": null;
}

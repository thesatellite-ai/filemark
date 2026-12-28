/**
 * Messages between the viewer and its reading worker (read.worker.ts), which
 * reads a long document off the page's thread. The whole document is read in
 * one go, so references, footnotes, heading ids and lines are those of the
 * whole file; the result comes back in sections of whole top-level blocks.
 */
import type { Element, RootContent } from "hast";
import type { Task } from "@filemark/tasks/pure";

export interface ReadRequest {
  id: number;
  text: string;
  lineOffset: number;
  ownTags: string[];
  glossary: [string, string][];
  /** The host follows `[[Name]]` links; their addresses are made on the page. */
  wikilinks: boolean;
}

/** The tasks of a long text, found off the page's thread (extractTasks). On a
 *  file with tens of thousands of tasks this is about a second of work. */
export interface TasksRequest {
  id: number;
  kind: "tasks";
  text: string;
  file: string;
}

export interface SectionInfo {
  /** Where the section starts and ends in the text (characters). */
  from: number;
  to: number;
  /** Its first and last line in the body (1-based, before front matter). */
  lineFrom: number;
  lineTo: number;
  /** Every element id in the section (headings, footnotes), in order. */
  ids: string[];
}

export interface Heading {
  id: string;
  text: string;
  depth: number;
}

export type ReadAnswer =
  | { id: number; kind: "plan"; sections: SectionInfo[]; headings: Heading[]; ms: number }
  /** `text`: the section's text as find in page reads the drawn page
   *  (findText), so a find counts and reaches sections not drawn yet. */
  | { id: number; kind: "section"; index: number; nodes: RootContent[]; text: string }
  | { id: number; kind: "error"; message: string };

/** The worker's first message, as soon as its script runs: it could start
 *  (a page's rules may forbid workers without any error the page can catch). */
export const WORKER_READY = { kind: "ready" } as const;

/** Tasks come back a part at a time (TASKS_PER_MESSAGE): the page reads each
 *  message in one go, and all of them at once stopped it for about half a
 *  second on a file with tens of thousands of tasks (BIG_FILES.md, Findings).
 *  `more`: further parts follow. */
export type TasksAnswer = { id: number; kind: "tasks"; tasks: Task[]; more: boolean } | { id: number; kind: "error"; message: string };

/** Tasks per message, so the page is never held long by one. */
export const TASKS_PER_MESSAGE = 2000;

export type { Element };

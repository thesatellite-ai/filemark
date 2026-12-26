import { createTwoFilesPatch } from "diff";
import { buildDiffNodes, CURRENT_ID, defaultPair } from "../../../chrome-ext/src/app/revision/compare";
import { createRevisionStore } from "../../../chrome-ext/src/app/revision/store";
import type { Revision, RevisionStore } from "../../../chrome-ext/src/app/revision/types";
import { UserError } from "./errors";
import type { StateFile } from "./stateFile";

/**
 * Revisions of a file, kept in its project's storage under the same keys the
 * window uses, so the command line and the window see the same history.
 */

/** The word for the file's text as it is now. */
export const CURRENT = "current";

/** The window's revision store, over a project's stored values. */
export function storedRevisions(shelf: StateFile<Record<string, unknown>>): RevisionStore {
  return createRevisionStore({
    get: async (key) => shelf.value[key],
    set: async (key, value) => {
      shelf.value[key] = value;
      shelf.save();
    },
    remove: async (key) => {
      delete shelf.value[key];
      shelf.save();
    },
  });
}

/**
 * One revision as `revision list` shows it. Its number is its place in the
 * list, oldest first, as the window labels it ("#3"), so "revision 3" on
 * screen and on the command line are the same one, also after a remove.
 */
export interface RevisionInfo {
  number: number;
  savedAt: string;
  lines: number;
}

export const revisionInfo = (r: Revision, index: number): RevisionInfo => ({
  number: index + 1,
  savedAt: new Date(r.capturedAt).toISOString(),
  lines: r.content.split("\n").length,
});

/** A stored revision by its number, from 1. */
export function revisionNamed(revisions: Revision[], word: string): Revision {
  const found = /^\d+$/.test(word) ? revisions[Number(word) - 1] : undefined;
  if (found) return found;
  const known = revisions.length ? `Its revisions are 1 to ${revisions.length}.` : "It has no revisions yet.";
  throw new UserError("not_found", `There is no revision "${word}" of this file. ${known}`);
}

/** The text of a revision, or of the file now. */
export function textOf(revisions: Revision[], word: string, current: string): string {
  return word === CURRENT ? current : revisionNamed(revisions, word).content;
}

/**
 * A plain unified diff. Left out, FROM and TO are what the window's diff view
 * compares first: the newest revision against the text now, or the two newest
 * revisions when the text has not changed since.
 */
export function unifiedDiff(revisions: Revision[], current: string, path: string, from?: string, to?: string): { from: string; to: string; diff: string } {
  const pair = defaultPair(buildDiffNodes(revisions, current));
  const word = (id: string): string => (id === CURRENT_ID ? CURRENT : String(revisions.findIndex((r) => r.id === id) + 1));
  const a = from ?? (pair ? word(pair.oldId) : undefined);
  const b = to ?? (from !== undefined ? CURRENT : pair ? word(pair.newId) : undefined);
  if (a === undefined || b === undefined) {
    throw new UserError("not_found", "There are not two versions of this file to compare yet: it has not changed since its last revision. Name them: filemark revision diff FILE FROM TO");
  }
  const [before, after] = [textOf(revisions, a, current), textOf(revisions, b, current)];
  if (before === after) return { from: a, to: b, diff: "" };
  const label = (id: string): string => (id === CURRENT ? `${path} (current)` : `${path} (revision ${id})`);
  // Its first line is a row of "=", which unified diffs elsewhere don't have.
  const diff = createTwoFilesPatch(label(a), label(b), before, after, "", "", { context: 3 });
  return { from: a, to: b, diff: diff.split("\n").slice(1).join("\n") };
}

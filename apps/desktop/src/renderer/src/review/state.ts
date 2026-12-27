import { useEffect } from "react";
import { create } from "zustand";
import type { Note, NotesStore } from "@/app/notes";
import { useLibrary } from "@/app/store";
import { changesOfId, changesTabId, isAppTabId, pathOfId } from "../../../shared/pages";
import type { FileReview, NoteDraft } from "../../../shared/requests/review";
import { attempt, bridge } from "../bridge";
import { addressOfId } from "../library";
import { showTab } from "../split";
import { useWindow } from "../windowState";

/**
 * Notes, review requests and changes made outside Filemark, as this window
 * shows them. The main process keeps them all; `review-changed` says when to
 * ask again, whoever changed them: this window, another one or a command.
 */

interface ReviewState {
  /** By file id, for the files that were shown. */
  files: Readonly<Record<string, FileReview>>;
  /** Goes up when anything about this project's files may be different. */
  rev: number;
}

export const useReview = create<ReviewState>(() => ({ files: {}, rev: 0 }));

const listeners = new Set<() => void>();

export function reviewChanged(): void {
  useReview.setState((s) => ({ rev: s.rev + 1 }));
  for (const listener of listeners) listener();
}

/** Null for a tab that is no file of the project. */
async function read(id: string): Promise<FileReview | null> {
  const file = isAppTabId(id) ? null : addressOfId(id);
  if (!file) return null;
  const review = await bridge.review({ cmd: "file", file });
  useReview.setState((s) => ({ files: { ...s.files, [id]: review } }));
  return review;
}

/** What is known about a file, asked again whenever it may have changed. */
export function useFileReview(id: string | null): FileReview | undefined {
  const rev = useReview((s) => s.rev);
  const known = useLibrary((s) => id !== null && s.files[id] !== undefined);
  useEffect(() => {
    if (id && known) void read(id).catch(() => undefined);
  }, [id, known, rev]);
  return useReview((s) => (id ? s.files[id] : undefined));
}

const draftOf = ({ id, quote, heading, line, anchorIndex, text }: Note): NoteDraft => ({ id, quote, heading, line, anchorIndex, text });

/** The notes panel's notes, kept with the file and read by the command line. */
export const notesStore: NotesStore = {
  load: async (id) => (await read(id))?.notes.map((n) => ({ ...draftOf(n), replies: n.replies, resolved: n.resolved })) ?? [],
  async save(id, notes) {
    const file = isAppTabId(id) ? null : addressOfId(id);
    if (file) await attempt(bridge.review({ cmd: "notes-save", file, notes: notes.map(draftOf) }));
  },
  resolve: async (note, on) => void (await attempt(bridge.review({ cmd: "resolve", note, on }))),
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  newId: () => `n-${[...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("")}`,
};

const nameOf = (id: string): string => pathOfId(id).split("/").at(-1)!;
const say = (text: string): void => useWindow.getState().notify(text);
export const plural = (n: number, word: string): string => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** The file the shown tab is about: itself, or the one whose changes it shows. */
export const reviewedFile = (id: string | null = useLibrary.getState().activeFileId): string | null => changesOfId(id) ?? (id && !isAppTabId(id) ? id : null);

export const openChanges = (id: string): Promise<void> => showTab(changesTabId(id));

/** The user is done with a request; its writer reads the notes when it likes. */
export async function finishReview(request: string, answer: string): Promise<void> {
  const done = await attempt(bridge.review({ cmd: "done", id: request, answer }).then(() => true));
  if (done) say("Done. The notes are ready for the agent.");
}

/** `pieces` empty: every change of the file. */
export async function decide(id: string, action: "accept" | "reject", pieces: string[] = []): Promise<void> {
  const file = addressOfId(id);
  if (!file) return;
  const answer = await attempt(bridge.review({ cmd: "decide", file, action, pieces }));
  if (!answer) return;
  const said: string[] = [];
  if (answer.done) said.push(action === "accept" ? `Accepted ${plural(answer.done, "change")} in ${nameOf(id)}.` : `Put back ${plural(answer.done, "change")} in ${nameOf(id)}. Undo brings ${answer.done === 1 ? "it" : "them"} back.`);
  if (answer.missing.length) said.push(`${plural(answer.missing.length, "change")} ${answer.missing.length === 1 ? "is" : "are"} not there any more: the file changed again. Nothing newer was touched.`);
  if (!said.length) said.push(`No change waits in ${nameOf(id)}.`);
  say(said.join(" "));
}

/** `decision` null: the last one of the project. */
export async function undoDecision(decision: string | null): Promise<void> {
  const undone = await attempt(bridge.review({ cmd: "undo", id: decision }));
  if (undone) say(undone.action === "accepted" ? `The changes in ${undone.path.split("/").at(-1)} wait again.` : `The changes in ${undone.path.split("/").at(-1)} are back in the file.`);
}

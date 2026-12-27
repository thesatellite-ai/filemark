import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { discard, docOf, isUnsaved, keepAllNow, openDoc, save, useDocs } from "./docs";
import { fileId } from "../../../shared/contract";
import { useSplit } from "../split";
import { comparedIds } from "./compare";

/**
 * Save, Don't Save or Cancel, asked before unsaved text would leave the
 * window: a tab closing, a tab group switching, the window closing or Filemark
 * quitting. A file still open in another tab (the other side) loses nothing,
 * so it is not asked about.
 */

export type Answer = "save" | "discard" | "cancel";

interface Question {
  ids: string[];
  /** What is about to happen, for the question's title. */
  why: string;
  answer(choice: Answer): void;
}

export const useQuestion = create<{ question: Question | null }>(() => ({ question: null }));

let queue: Promise<unknown> = Promise.resolve();

function ask(ids: string[], why: string): Promise<Answer> {
  // One question at a time; a second waits for the first.
  const next = queue.then(
    () =>
      new Promise<Answer>((resolve) => {
        useQuestion.setState({
          question: {
            ids,
            why,
            answer(choice) {
              useQuestion.setState({ question: null });
              resolve(choice);
            },
          },
        });
      }),
  );
  queue = next.catch(() => undefined);
  return next;
}

/** Saves or drops the text of these files as answered. False: something stays unsaved, so nothing closes. */
async function settle(ids: string[], answer: Answer): Promise<boolean> {
  if (answer === "cancel") return false;
  if (answer === "discard") {
    for (const id of ids) await discard(id);
    return true;
  }
  let all = true;
  for (const id of ids) {
    // Text kept from before the window started is saved through its model.
    await openDoc(id);
    const result = await save(id);
    // "nothing" with the text still unsaved: it could not even be opened, so nothing was written.
    if (result !== "saved" && (result !== "nothing" || isUnsaved(id))) all = false;
  }
  return all;
}

const nameOf = (id: string): string => useLibrary.getState().files[id]?.name ?? id.slice(id.indexOf(":") + 1);

/** The question's words for these files. */
export function questionText(ids: string[]): { title: string; detail: string } {
  if (ids.length === 1) {
    return { title: `Save the changes you made to ${nameOf(ids[0]!)}?`, detail: "Your changes are lost if you don't save them." };
  }
  return { title: `Save the changes you made to ${ids.length} files?`, detail: ids.map(nameOf).join(", ") };
}

/**
 * Before tabs close: true when nothing unsaved is lost, after asking when it
 * would be. `staying`: tabs that stay open somewhere after the change.
 */
export async function canLeave(ids: readonly string[], why: string, staying: ReadonlySet<string> = new Set()): Promise<boolean> {
  const lost = [...new Set(ids)].filter((id) => isUnsaved(id) && !staying.has(id));
  if (lost.length === 0) return true;
  // The question is answered with the text as it is now.
  await keepAllNow();
  return settle(lost, await ask(lost, why));
}

/** For the shell: tabs are about to close on the active side. One also open
 *  on the other side, or shown by a compare tab that stays, keeps its text there. */
export function canCloseTabs(ids: readonly string[]): Promise<boolean> {
  const other = new Set([...(useSplit.getState().split?.other.tabs.map(fileId) ?? []), ...comparedIds(ids)]);
  return canLeave(ids, "close", other);
}

/** The window closes or the app quits: every unsaved text is asked about. True: go on. */
export async function canCloseWindow(): Promise<boolean> {
  const ids = [...useDocs.getState().unsaved];
  if (ids.length === 0) return true;
  await keepAllNow();
  return settle(ids, await ask(ids, "window"));
}

/** Read-only files have nothing to save; used to word the buttons. */
export const canSaveAll = (ids: string[]): boolean => ids.every((id) => !docOf(id)?.readOnly);

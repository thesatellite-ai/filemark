import type * as Api from "monaco-editor/editor";
import type { PaneSide } from "../../../shared/contract";
import { activeSide } from "../split";

/**
 * The editor on each side, and what each side remembers per file: where the
 * cursor and the scroll were, and a place to show next (⌘E from the page).
 */

const bySide = new Map<PaneSide, Api.editor.IStandaloneCodeEditor>();
const views = new Map<string, Api.editor.ICodeEditorViewState>();
const places = new Map<string, number>();

const keyOf = (side: PaneSide, id: string): string => `${side}\n${id}`;

export function setEditorOf(side: PaneSide, editor: Api.editor.IStandaloneCodeEditor | null): void {
  if (editor) bySide.set(side, editor);
  else bySide.delete(side);
}

export const editorOf = (side: PaneSide): Api.editor.IStandaloneCodeEditor | null => bySide.get(side) ?? null;

/** The editor keys and commands act on: the active side's, when it edits. */
export const activeEditor = (): Api.editor.IStandaloneCodeEditor | null => editorOf(activeSide());

export function rememberView(side: PaneSide, id: string, view: Api.editor.ICodeEditorViewState | null): void {
  if (view) views.set(keyOf(side, id), view);
}

export const viewOf = (side: PaneSide, id: string): Api.editor.ICodeEditorViewState | null => views.get(keyOf(side, id)) ?? null;

/** The line to put at the top when the file shows in this side's editor next. */
export function showLineNext(side: PaneSide, id: string, line: number): void {
  places.set(keyOf(side, id), line);
}

export function takePlace(side: PaneSide, id: string): number | null {
  const key = keyOf(side, id);
  const line = places.get(key);
  places.delete(key);
  return line ?? null;
}

/** A file that closed everywhere forgets its places. */
export function forgetFile(id: string): void {
  for (const key of [...views.keys()]) if (key.endsWith(`\n${id}`)) views.delete(key);
  for (const key of [...places.keys()]) if (key.endsWith(`\n${id}`)) places.delete(key);
}

/** A renamed or moved file keeps its places on every side. */
export function movedFile(from: string, to: string): void {
  for (const map of [views, places] as Map<string, unknown>[]) {
    for (const [key, value] of [...map]) {
      if (!key.endsWith(`\n${from}`)) continue;
      map.delete(key);
      map.set(`${key.slice(0, key.length - from.length)}${to}`, value);
    }
  }
}

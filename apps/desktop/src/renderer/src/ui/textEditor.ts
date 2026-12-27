import type * as Api from "monaco-editor/editor";
import { useLibrary } from "@/app/store";
import { useDocs } from "../editor/docs";
import { monacoNow } from "../editor/monaco/load";
import { EDITOR } from "./names";

/** An open text editor as text. The page holds only the lines in sight and a
 *  hidden field, so the text comes from the editor itself. */
export interface EditorText {
  editor: Api.editor.IStandaloneCodeEditor;
  /** `"plan.md", 40 lines, cursor at 3:12, not saved`. */
  summary: string;
  count: number;
  /** From the first line in sight, at most `max` of them; null for all. */
  lines(max: number | null): { first: number; lines: string[] };
}

export function editorOfElement(el: Element): Api.editor.IStandaloneCodeEditor | null {
  const box = el.closest(EDITOR);
  if (!box) return null;
  const all = (monacoNow()?.editor.getEditors() ?? []) as Api.editor.IStandaloneCodeEditor[];
  return all.find((e) => e.getDomNode() === box || e.getContainerDomNode() === box || e.getContainerDomNode().contains(box)) ?? null;
}

export function editorAt(el: Element): EditorText | null {
  const editor = editorOfElement(el);
  const model = editor?.getModel();
  if (!editor || !model) return null;
  const fileId = el.closest<HTMLElement>("[data-fv-file]")?.dataset.fvFile;
  const name = fileId ? (useLibrary.getState().files[fileId]?.path ?? "") : "";
  const at = editor.getPosition();
  const picked = editor.getSelection();
  const count = model.getLineCount();
  const readOnly = editor.getRawOptions().readOnly === true;
  const summary = [
    JSON.stringify(name),
    `${count} ${count === 1 ? "line" : "lines"}`,
    ...(at ? [`cursor at ${at.lineNumber}:${at.column}`] : []),
    ...(picked && !picked.isEmpty() ? ["text selected"] : []),
    ...(readOnly ? ["read only"] : []),
    ...(fileId && useDocs.getState().unsaved.has(fileId) ? ["not saved"] : []),
    ...(editor.hasTextFocus() ? ["focused"] : []),
  ].join(", ");
  return {
    editor,
    summary,
    count,
    lines(max) {
      if (max === null || count <= max) return { first: 1, lines: model.getLinesContent() };
      const first = Math.min(editor.getVisibleRanges()[0]?.startLineNumber ?? 1, count - max + 1);
      return { first, lines: Array.from({ length: max }, (_, i) => model.getLineContent(first + i)) };
    },
  };
}

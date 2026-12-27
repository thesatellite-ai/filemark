import type * as Api from "monaco-editor/editor";
import { useLibrary } from "@/app/store";
import { useDocs } from "../editor/docs";
import { monacoNow } from "../editor/monaco/load";
import { EDITOR, EDITOR_WIDGETS } from "./names";

/** An open text editor as text. The page holds only the lines in sight and a
 *  hidden field, so the text comes from the editor itself. */
export interface EditorText {
  editor: Api.editor.IStandaloneCodeEditor;
  /** `"plan.md", 40 lines, cursor at 3:12, not saved`. */
  summary: string;
  count: number;
  /** In a compare tab, the lines that differ from the other side: "-" on the left, "+" on the right. */
  marks: Map<number, "-" | "+">;
  /** From the first line in sight, at most `max` of them; null for all. */
  lines(max: number | null): { first: number; lines: string[] };
}

export function editorOfElement(el: Element): Api.editor.IStandaloneCodeEditor | null {
  const box = el.closest(EDITOR);
  // A field of the find bar is its own control, not the text.
  if (!box || el.closest(EDITOR_WIDGETS)) return null;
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
  const marks = compareMarks(editor);
  const summary = [
    JSON.stringify(name),
    `${count} ${count === 1 ? "line" : "lines"}`,
    ...(at ? [`cursor at ${at.lineNumber}:${at.column}`] : []),
    ...(picked && !picked.isEmpty() ? ["text selected"] : []),
    ...(readOnly ? ["read only"] : []),
    ...compareSummary(editor, marks),
    ...(fileId && useDocs.getState().unsaved.has(fileId) ? ["not saved"] : []),
    ...(editor.hasTextFocus() ? ["focused"] : []),
  ].join(", ");
  return {
    editor,
    summary,
    count,
    marks,
    lines(max) {
      if (max === null || count <= max) return { first: 1, lines: model.getLinesContent() };
      const first = Math.min(editor.getVisibleRanges()[0]?.startLineNumber ?? 1, count - max + 1);
      return { first, lines: Array.from({ length: max }, (_, i) => model.getLineContent(first + i)) };
    },
  };
}

/** The compare tab this editor is a side of, and which side. */
function sideOf(editor: Api.editor.IStandaloneCodeEditor): { diff: Api.editor.IStandaloneDiffEditor; left: boolean } | null {
  for (const diff of (monacoNow()?.editor.getDiffEditors() ?? []) as Api.editor.IStandaloneDiffEditor[]) {
    if (diff.getOriginalEditor() === editor) return { diff, left: true };
    if (diff.getModifiedEditor() === editor) return { diff, left: false };
  }
  return null;
}

function compareMarks(editor: Api.editor.IStandaloneCodeEditor): Map<number, "-" | "+"> {
  const marks = new Map<number, "-" | "+">();
  const side = sideOf(editor);
  for (const change of side?.diff.getLineChanges() ?? []) {
    const [start, end] = side!.left ? [change.originalStartLineNumber, change.originalEndLineNumber] : [change.modifiedStartLineNumber, change.modifiedEndLineNumber];
    // An end of 0: nothing on this side, the lines are only on the other.
    for (let line = start; end > 0 && line <= end; line++) marks.set(line, side!.left ? "-" : "+");
  }
  return marks;
}

function compareSummary(editor: Api.editor.IStandaloneCodeEditor, marks: Map<number, "-" | "+">): string[] {
  const side = sideOf(editor);
  if (!side) return [];
  const changes = side.diff.getLineChanges();
  if (!changes) return [`${side.left ? "left" : "right"} side of a compare, differences still being worked out`];
  if (!changes.length) return [`${side.left ? "left" : "right"} side of a compare, no differences`];
  const mark = side.left ? "-" : "+";
  return [`${side.left ? "left" : "right"} side of a compare, ${changes.length} ${changes.length === 1 ? "difference" : "differences"}, ${marks.size} ${marks.size === 1 ? "line" : "lines"} here marked ${mark}`];
}

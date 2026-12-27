import type * as Api from "monaco-editor/editor";
import type { PaneSide } from "../../../shared/contract";
import { boxOf, shownOn } from "../sideView";
import { useSplit } from "../split";
import { shownTextOf, diskTextOf } from "./docs";
import { monacoNow } from "./monaco/load";
import { pageTopLine, scrollPageTo } from "./place";

/**
 * Edit with preview: the text on one side, its page on the other, scrolling
 * together. The side the user last scrolled, typed in or clicked leads; the
 * other follows, so the two never chase each other.
 */

/** How long after the user's last input a side's scroll still leads. */
const INPUT_MS = 1000;
/** After typing, the page is drawn anew a moment later; then it follows again. */
const AFTER_TYPING_MS = 450;

/** The editor's top line with the share of it scrolled past, from 1. */
export function editorTopLine(editor: Api.editor.ICodeEditor): number {
  const model = editor.getModel();
  if (!model) return 1;
  const top = editor.getScrollTop();
  let lo = 1;
  let hi = model.getLineCount();
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (editor.getTopForLineNumber(mid) <= top) lo = mid;
    else hi = mid - 1;
  }
  const start = editor.getTopForLineNumber(lo);
  const next = lo < model.getLineCount() ? editor.getTopForLineNumber(lo + 1) : start + editor.getOption(monacoNow()!.editor.EditorOption.lineHeight);
  return lo + (next > start ? Math.min(1, (top - start) / (next - start)) : 0);
}

/** Scrolls the editor so the line (with a share) is at its top. */
export function scrollEditorTo(editor: Api.editor.ICodeEditor, line: number): void {
  const model = editor.getModel();
  if (!model) return;
  const whole = Math.min(model.getLineCount(), Math.max(1, Math.floor(line)));
  const start = editor.getTopForLineNumber(whole);
  const next = whole < model.getLineCount() ? editor.getTopForLineNumber(whole + 1) : start;
  editor.setScrollTop(start + (line - whole) * (next - start), monacoNow()!.editor.ScrollType.Immediate);
}

const otherOf = (side: PaneSide): PaneSide => (side === "left" ? "right" : "left");

export function syncWithPreview(editor: Api.editor.ICodeEditor, fileId: () => string | null, side: PaneSide): () => void {
  let lead: "editor" | "page" | null = null;
  let leadAt = 0;
  let following = false;
  let frame = 0;

  /** The other side's page box, when it shows this file and the sides scroll together. */
  const page = (): HTMLElement | null => {
    const id = fileId();
    const split = useSplit.getState().split;
    if (!id || !split?.together) return null;
    const other = otherOf(side);
    return shownOn(other) === id ? boxOf(other) : null;
  };
  const text = (): string => {
    const id = fileId();
    return id ? (shownTextOf(id) ?? diskTextOf(id) ?? "") : "";
  };

  const pageFollows = () => {
    const box = page();
    if (!box) return;
    following = true;
    try {
      scrollPageTo(box, editorTopLine(editor), text());
    } finally {
      following = false;
    }
  };
  const editorFollows = (box: HTMLElement) => {
    const line = pageTopLine(box, text());
    if (line === null) return;
    following = true;
    try {
      scrollEditorTo(editor, line);
    } finally {
      following = false;
    }
  };

  const fromEditor = () => {
    lead = "editor";
    leadAt = performance.now();
  };
  // The container: the editor's own node is null while no file is shown.
  const node = editor.getContainerDomNode();
  const inputs = ["wheel", "keydown", "pointerdown", "touchstart"] as const;
  for (const name of inputs) node.addEventListener(name, fromEditor, { capture: true, passive: true });

  const scrolled = editor.onDidScrollChange((e) => {
    if (!e.scrollTopChanged || following || lead !== "editor" || performance.now() - leadAt > INPUT_MS) return;
    leadAt = performance.now();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(pageFollows);
  });
  let typingTimer = 0;
  const typed = editor.onDidChangeModelContent(() => {
    fromEditor();
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(() => {
      if (lead === "editor") pageFollows();
    }, AFTER_TYPING_MS);
  });

  const fromPage = (e: Event) => {
    const box = page();
    if (box && e.target instanceof Node && box.contains(e.target)) {
      lead = "page";
      leadAt = performance.now();
    }
  };
  const pageScrolled = (e: Event) => {
    const box = page();
    if (!box || e.target !== box || following || lead !== "page" || performance.now() - leadAt > INPUT_MS) return;
    leadAt = performance.now();
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => editorFollows(box));
  };
  for (const name of inputs) document.addEventListener(name, fromPage, { capture: true, passive: true });
  document.addEventListener("scroll", pageScrolled, { capture: true, passive: true });

  return () => {
    for (const name of inputs) node.removeEventListener(name, fromEditor, { capture: true });
    for (const name of inputs) document.removeEventListener(name, fromPage, { capture: true });
    document.removeEventListener("scroll", pageScrolled, { capture: true });
    scrolled.dispose();
    typed.dispose();
    cancelAnimationFrame(frame);
    window.clearTimeout(typingTimer);
  };
}

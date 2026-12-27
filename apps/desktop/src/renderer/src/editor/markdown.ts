import type * as Api from "monaco-editor/editor";
import { useLibrary } from "@/app/store";
import { addressOfId, edit, idOfModel, modelOf } from "./docs";
import { pasteImage } from "./pasteImage";
import { monacoNow } from "./monaco/load";

/**
 * Help for writing markdown: keys for bold, italic, link, list and task;
 * lists that go on with Enter; file names and headings offered in links; a
 * web address pasted over words makes them a link; a pasted image is saved
 * next to the document.
 */

const MARKDOWN = "editorLangId =~ /^(markdown|mdx)$/";
const isMarkdown = (model: Api.editor.ITextModel | null): boolean => model !== null && /^(markdown|mdx)$/.test(model.getLanguageId());

/** A list line: indent, marker, space, an optional task box, the rest. */
const LIST = /^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s+)?(.*)$/;

function wrap(editor: Api.editor.ICodeEditor, mark: string): void {
  const model = editor.getModel();
  const monaco = monacoNow();
  if (!model || !monaco) return;
  const edits = (editor.getSelections() ?? []).map((sel) => {
    const text = model.getValueInRange(sel);
    const wrapped = text.startsWith(mark) && text.endsWith(mark) && text.length >= mark.length * 2;
    return { range: sel, text: wrapped ? text.slice(mark.length, -mark.length) : `${mark}${text}${mark}` };
  });
  editor.pushUndoStop();
  editor.executeEdits("markdown", edits);
  // An empty selection puts the cursor between the marks, ready to type.
  const sel = editor.getSelection();
  if (sel && sel.isEmpty() && edits.length === 1 && edits[0]!.text === `${mark}${mark}`) {
    editor.setPosition({ lineNumber: sel.startLineNumber, column: sel.startColumn - mark.length });
  }
  editor.pushUndoStop();
}

function link(editor: Api.editor.ICodeEditor): void {
  const model = editor.getModel();
  const sel = editor.getSelection();
  if (!model || !sel) return;
  const text = model.getValueInRange(sel);
  editor.pushUndoStop();
  editor.executeEdits("markdown", [{ range: sel, text: `[${text}]()` }]);
  // The cursor waits inside the (), where the address goes.
  const end = sel.getEndPosition();
  const line = sel.startLineNumber === sel.endLineNumber ? end.lineNumber : end.lineNumber;
  const column = (sel.startLineNumber === sel.endLineNumber ? sel.startColumn + text.length : end.column) + 3;
  editor.setPosition({ lineNumber: line, column });
  editor.pushUndoStop();
}

/** Makes the selected lines list items, or tasks; again takes the marker away. */
function listLines(editor: Api.editor.ICodeEditor, task: boolean): void {
  const model = editor.getModel();
  const monaco = monacoNow();
  const sel = editor.getSelection();
  if (!model || !monaco || !sel) return;
  const lines: number[] = [];
  for (let n = sel.startLineNumber; n <= sel.endLineNumber; n++) lines.push(n);
  const all = lines.every((n) => {
    const m = LIST.exec(model.getLineContent(n));
    return m && (!task || m[6]);
  });
  const edits = lines.map((n) => {
    const content = model.getLineContent(n);
    const m = LIST.exec(content);
    const indent = /^\s*/.exec(content)![0];
    let next: string;
    if (all && m) next = `${m[1]}${m[7]}`;
    else if (m) next = `${m[1]}${m[2]}${m[5]}${task ? "[ ] " : ""}${m[6] ?? ""}${m[7]}`;
    else next = `${indent}- ${task ? "[ ] " : ""}${content.slice(indent.length)}`;
    return { range: new monaco.Range(n, 1, n, content.length + 1), text: next };
  });
  editor.pushUndoStop();
  editor.executeEdits("markdown", edits);
  editor.pushUndoStop();
}

/** Enter on a list line starts the next item; on an empty item it ends the list. False: a plain Enter. */
function continueList(editor: Api.editor.ICodeEditor): boolean {
  const model = editor.getModel();
  const monaco = monacoNow();
  const selections = editor.getSelections();
  if (!model || !monaco || !selections || selections.length !== 1 || !selections[0]!.isEmpty()) return false;
  const pos = selections[0]!.getPosition();
  const content = model.getLineContent(pos.lineNumber);
  const m = LIST.exec(content);
  if (!m) return false;
  const [, indent, , number, close, space, box, rest] = m;
  const markerEnd = content.length - (rest ?? "").length;
  if (pos.column - 1 < markerEnd) return false;
  editor.pushUndoStop();
  if (!rest && pos.column - 1 === content.length) {
    // An empty item: the list ends here.
    editor.executeEdits("markdown", [{ range: new monaco.Range(pos.lineNumber, 1, pos.lineNumber, content.length + 1), text: "" }]);
  } else {
    const marker = number !== undefined ? `${Number(number) + 1}${close}` : m[2]!;
    const next = `\n${indent}${marker}${space}${box ? "[ ] " : ""}`;
    editor.executeEdits("markdown", [{ range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column), text: next, forceMoveMarkers: true }]);
  }
  editor.pushUndoStop();
  return true;
}

const WEB = /^https?:\/\/\S+$/;

/** Adds the helpers to one editor; they act only while it shows markdown. */
export function addMarkdownHelpers(editor: Api.editor.IStandaloneCodeEditor, fileId: () => string): void {
  const monaco = monacoNow();
  if (!monaco) return;
  registerCompletion(monaco);
  const { KeyMod, KeyCode } = monaco;
  const actions: Api.editor.IActionDescriptor[] = [
    { id: "filemark.bold", label: "Markdown: Bold", keybindings: [KeyMod.CtrlCmd | KeyCode.KeyB], run: (e) => wrap(e, "**") },
    { id: "filemark.italic", label: "Markdown: Italic", keybindings: [KeyMod.CtrlCmd | KeyCode.KeyI], run: (e) => wrap(e, "*") },
    { id: "filemark.link", label: "Markdown: Link", keybindings: [KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyK], run: (e) => link(e) },
    { id: "filemark.list", label: "Markdown: List", keybindings: [KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyL], run: (e) => listLines(e, false) },
    { id: "filemark.task", label: "Markdown: Task", keybindings: [KeyMod.CtrlCmd | KeyMod.Alt | KeyCode.KeyT], run: (e) => listLines(e, true) },
  ];
  for (const action of actions) editor.addAction({ ...action, precondition: `${MARKDOWN} && !editorReadonly` });
  editor.addAction({
    id: "filemark.listEnter",
    label: "Markdown: New list item",
    keybindings: [KeyCode.Enter],
    precondition: `${MARKDOWN} && !editorReadonly && !suggestWidgetVisible && !inSnippetMode && editorTextFocus`,
    run: (e) => {
      if (!continueList(e)) e.trigger("keyboard", "type", { text: "\n" });
    },
  });

  // Before Monaco's own paste: a web address over words, or an image.
  editor.getContainerDomNode().addEventListener(
    "paste",
    (e) => {
      const model = editor.getModel();
      if (!isMarkdown(model) || editor.getOption(monaco.editor.EditorOption.readOnly)) return;
      const data = e.clipboardData;
      const image = [...(data?.files ?? [])].find((f) => f.type.startsWith("image/"));
      if (image) {
        e.preventDefault();
        e.stopPropagation();
        void pasteImage(editor, fileId(), image);
        return;
      }
      const text = data?.getData("text/plain").trim() ?? "";
      const sel = editor.getSelection();
      if (!WEB.test(text) || !sel || sel.isEmpty() || (editor.getSelections()?.length ?? 0) > 1) return;
      e.preventDefault();
      e.stopPropagation();
      const words = model!.getValueInRange(sel);
      editor.pushUndoStop();
      editor.executeEdits("markdown", [{ range: sel, text: `[${words}](${text})` }]);
      editor.pushUndoStop();
    },
    { capture: true },
  );
}

let registered = false;

/** File names inside `](`, and headings after `#`. */
function registerCompletion(monaco: NonNullable<ReturnType<typeof monacoNow>>): void {
  if (registered) return;
  registered = true;
  for (const language of ["markdown", "mdx"]) {
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: ["(", "/", "#"],
      async provideCompletionItems(model, position) {
        const before = model.getValueInRange(new monaco.Range(position.lineNumber, 1, position.lineNumber, position.column));
        const m = /\]\(([^)\s]*)$/.exec(before);
        if (!m) return { suggestions: [] };
        const typed = m[1]!;
        const hash = typed.indexOf("#");
        const doc = docOfModel(model);
        if (!doc) return { suggestions: [] };
        if (hash >= 0) {
          const target = typed.slice(0, hash) ? resolve(doc.dir, typed.slice(0, hash)) : doc.path;
          const text = target === doc.path ? model.getValue() : await textOf(doc.folderId, target);
          const range = new monaco.Range(position.lineNumber, position.column - (typed.length - hash - 1), position.lineNumber, position.column);
          return {
            suggestions: headingsOf(text).map((h) => ({ label: h, kind: monaco.languages.CompletionItemKind.Reference, insertText: slugify(h), filterText: slugify(h), range })),
          };
        }
        const slash = typed.lastIndexOf("/");
        const range = new monaco.Range(position.lineNumber, position.column - (typed.length - slash - 1), position.lineNumber, position.column);
        const typedDir = typed.slice(0, slash + 1);
        const suggestions = Object.values(useLibrary.getState().files)
          .filter((f) => f.folderId === doc.folderId && f.path !== doc.path && !f.missing)
          .map((f) => relative(doc.dir, f.path))
          .filter((rel) => rel.startsWith(typedDir))
          .map((rel) => ({ label: rel, kind: monaco.languages.CompletionItemKind.File, insertText: encodeURI(rel.slice(typedDir.length)).replace(/\(/g, "%28").replace(/\)/g, "%29"), range }));
        return { suggestions };
      },
    });
  }
}

function docOfModel(model: Api.editor.ITextModel): { folderId: string; path: string; dir: string } | null {
  const id = idOfModel(model);
  const address = id ? addressOfId(id) : null;
  if (!address) return null;
  const { folderId, relPath: path } = address;
  return { folderId, path, dir: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "" };
}

async function textOf(folderId: string, path: string): Promise<string> {
  const id = `${folderId}:${path}`;
  const open = modelOf(id);
  if (open) return open.getValue();
  const address = addressOfId(id);
  if (!address) return "";
  try {
    return (await edit({ cmd: "read", entry: address })).text;
  } catch {
    return "";
  }
}

/** The heading's id as the page makes it (GitHub's way). */
const slugify = (heading: string): string =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");

function headingsOf(text: string): string[] {
  const out: string[] = [];
  let fence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push(m[1]!);
  }
  return out;
}

/** A path from the document's folder to another file, with ../ where needed. */
function relative(fromDir: string, to: string): string {
  const from = fromDir ? fromDir.split("/") : [];
  const parts = to.split("/");
  let same = 0;
  while (same < from.length && same < parts.length - 1 && from[same] === parts[same]) same++;
  return [...from.slice(same).map(() => ".."), ...parts.slice(same)].join("/");
}

function resolve(fromDir: string, rel: string): string {
  const out = fromDir ? fromDir.split("/") : [];
  for (const part of decodeURI(rel).split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

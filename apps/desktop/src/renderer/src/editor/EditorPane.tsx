import { useEffect, useRef, useState } from "react";
import type * as Api from "monaco-editor/editor";
import { useSettings, type EditorSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import type { PaneSide } from "../../../shared/contract";
import { useSplit } from "../split";
import { compareWithDisk } from "./compare";
import { isUnsaved, modelOf, openDoc, save, takeDisk, useDocs } from "./docs";
import { rememberView, setEditorOf, takePlace, viewOf } from "./editors";
import { addMarkdownHelpers } from "./markdown";
import { loadMonaco } from "./monaco/load";
import { applyTheme, EDITOR_THEME } from "./monaco/theme";
import { scrollEditorTo, syncWithPreview } from "./previewSync";

/** The editor's options from the settings. */
function optionsOf(s: EditorSettings): Api.editor.IEditorOptions & Api.editor.IGlobalEditorOptions {
  return {
    fontSize: s.fontSize,
    wordWrap: s.wordWrap ? "on" : "off",
    minimap: { enabled: s.minimap },
    renderWhitespace: s.whitespace,
    tabSize: s.tabSize,
  };
}

/**
 * A file's text for editing, on one side. One Monaco editor per side; the
 * file's model (its text and undo history) is shared, so switching tabs or
 * showing the file on the other side keeps both.
 */
export function EditorPane({ fileId, side, active }: { fileId: string; side: PaneSide; active: boolean }) {
  const holder = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Api.editor.IStandaloneCodeEditor | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const settings = useSettings((s) => s.settings.editor);
  const theme = useLibrary((s) => s.theme);
  const readOnly = useDocs((s) => s.docs[fileId]?.readOnly ?? null);
  const together = useSplit((s) => s.split?.together ?? false);
  const shownId = useRef(fileId);
  shownId.current = fileId;
  const isActive = useRef(active);
  isActive.current = active;

  // One editor for the life of this side.
  useEffect(() => {
    let made: Api.editor.IStandaloneCodeEditor | null = null;
    let gone = false;
    void loadMonaco().then((monaco) => {
      if (gone || !holder.current) return;
      applyTheme(monaco);
      made = monaco.editor.create(holder.current, {
        model: null,
        theme: EDITOR_THEME,
        automaticLayout: true,
        fixedOverflowWidgets: true,
        // A textarea, not EditContext: the Mac's dictation, accents and dead
        // keys, the Edit menu and the app's own keys all know a textarea.
        editContext: false,
        quickSuggestions: false,
        wordBasedSuggestions: "off",
        detectIndentation: true,
        scrollBeyondLastLine: false,
        padding: { top: 12, bottom: 12 },
        renderLineHighlightOnlyWhenFocus: true,
        ...optionsOf(useSettings.getState().settings.editor),
      });
      const node = made.getContainerDomNode();
      const editorNow = made;
      // The Edit menu's Undo and Redo reach the textarea as these inputs.
      node.addEventListener(
        "beforeinput",
        (e) => {
          if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
          e.preventDefault();
          editorNow.trigger("menu", e.inputType === "historyUndo" ? "undo" : "redo", null);
        },
        { capture: true },
      );
      // Auto save "when you leave the file".
      made.onDidBlurEditorText(() => {
        const id = shownId.current;
        if (useSettings.getState().settings.editor.autoSave === "leave" && isUnsaved(id)) void save(id);
      });
      addMarkdownHelpers(made, () => shownId.current);
      setEditorOf(side, made);
      setEditor(made);
    });
    return () => {
      gone = true;
      if (made) {
        const model = made.getModel();
        if (model) rememberView(side, shownId.current, made.saveViewState());
        setEditorOf(side, null);
        made.dispose();
      }
    };
  }, [side]);

  // The file's model, with the place it was left at.
  useEffect(() => {
    if (!editor) return;
    let current = true;
    setFailed(null);
    openDoc(fileId).then(
      (model) => {
        if (!current) return;
        if (!model) return setFailed("This file is not in the project any more.");
        // The same model after a rename: the cursor and scroll stay as they are.
        const another = editor.getModel() !== model;
        if (another) editor.setModel(model);
        const line = takePlace(side, fileId);
        const view = viewOf(side, fileId);
        if (line !== null) {
          editor.setPosition({ lineNumber: Math.max(1, Math.floor(line)), column: 1 });
          scrollEditorTo(editor, line);
        } else if (view && another) editor.restoreViewState(view);
        if (isActive.current) editor.focus();
      },
      (err: unknown) => current && setFailed(err instanceof Error ? err.message : String(err)),
    );
    return () => {
      current = false;
      // After a rename the model belongs to the new name, which keeps the view.
      if (editor.getModel() && editor.getModel() === modelOf(fileId)) rememberView(side, fileId, editor.saveViewState());
      // Auto save "when you leave the file": another tab shows here now.
      if (useSettings.getState().settings.editor.autoSave === "leave" && isUnsaved(fileId)) void save(fileId);
    };
  }, [editor, fileId, side]);

  useEffect(() => {
    editor?.updateOptions({ ...optionsOf(settings), readOnly: readOnly !== null, readOnlyMessage: readOnly ? { value: readOnly } : undefined });
  }, [editor, settings, readOnly]);

  useEffect(() => {
    if (active) editor?.focus();
  }, [editor, active]);

  // The theme's colors are on the page a moment after it changes.
  useEffect(() => {
    const frame = requestAnimationFrame(() => void loadMonaco().then(applyTheme));
    return () => cancelAnimationFrame(frame);
  }, [theme]);

  // Edit with preview: the page on the other side follows.
  useEffect(() => {
    if (!editor || !together) return;
    return syncWithPreview(editor, () => shownId.current, side);
  }, [editor, together, side]);

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-fv-editor={side} data-fv-file={fileId}>
      <DiskBar fileId={fileId} />
      {failed && <p className="text-destructive px-4 py-3 text-sm">{failed}</p>}
      <div ref={holder} className="min-h-0 flex-1" data-fv-editor-box />
    </div>
  );
}

/** Says what is different about the file on disk, or why it can't be changed. */
function DiskBar({ fileId }: { fileId: string }) {
  const doc = useDocs((s) => s.docs[fileId]);
  const unsaved = useDocs((s) => s.unsaved.has(fileId));
  if (!doc) return null;
  let text: string;
  let actions: { label: string; run: () => void }[] = [];
  if (doc.readOnly) {
    text = `Read only. ${doc.readOnly}`;
  } else if (doc.disk === "gone") {
    text = "This file is not on disk any more. Save to make it again.";
    actions = [{ label: "Save", run: () => void save(fileId) }];
  } else if (doc.conflict || (doc.disk === "changed" && unsaved)) {
    text = doc.conflict ? "Not saved: the file changed on disk since you started editing." : "The file changed on disk while you were editing.";
    actions = [
      { label: "Compare", run: () => void compareWithDisk(fileId) },
      { label: "Use the disk's text", run: () => void takeDisk(fileId) },
      { label: "Keep mine", run: () => void save(fileId, true) },
    ];
  } else return null;
  return (
    <div className="bg-muted text-foreground flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-[13px]" data-disk-bar={doc.readOnly ? "read-only" : doc.disk === "gone" ? "gone" : "changed"} role="status">
      <span className="min-w-0 flex-1">{text}</span>
      {actions.map((a) => (
        <Button key={a.label} size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={a.run}>
          {a.label}
        </Button>
      ))}
    </div>
  );
}

import { useEffect, useRef } from "react";
import type * as Api from "monaco-editor/editor";
import { useSettings } from "@/app/settings";
import { loadCompare, setCompareFocus, useCompare } from "./compare";
import { loadMonaco } from "./monaco/load";
import { EDITOR_THEME } from "./monaco/theme";

/** Where each compare tab was scrolled, so switching away and back keeps it. */
const places = new Map<string, Api.editor.IDiffEditorViewState>();

/** A compare tab: the two paths, then the two texts side by side. */
export function CompareTab({ id, active }: { id: string; active: boolean }) {
  const view = useCompare((s) => s.views[id]);
  useEffect(() => void loadCompare(id), [id, view]);
  if (!view) return <div className="min-h-0 flex-1" data-compare-view data-compare-loading />;
  if ("missing" in view) {
    return (
      <div className="text-muted-foreground min-h-0 flex-1 p-6 text-[13px]" data-compare-view data-compare-missing>
        {view.missing}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-compare-view>
      <div className="text-muted-foreground grid shrink-0 grid-cols-2 gap-2 border-b px-3 py-1 text-xs">
        <span className="truncate" title={view.left.title} data-compare-left>
          {view.left.title}
        </span>
        <span className="truncate" title={view.right.title} data-compare-right>
          {view.right.title}
        </span>
      </div>
      <DiffBox id={id} active={active} original={view.left.model} modified={view.right.model} leftEditable={!view.left.own} />
    </div>
  );
}

interface DiffBoxProps {
  id: string;
  active: boolean;
  original: Api.editor.ITextModel;
  modified: Api.editor.ITextModel;
  leftEditable: boolean;
}

function DiffBox({ id, active, original, modified, leftEditable }: DiffBoxProps) {
  const holder = useRef<HTMLDivElement>(null);
  const diffRef = useRef<Api.editor.IStandaloneDiffEditor | null>(null);
  // Read when the editor is made; a change of it alone keeps the editor.
  const activeRef = useRef(active);
  activeRef.current = active;
  /** Back in the side typed in last. */
  const focus = (): void => {
    const diff = diffRef.current;
    if (diff) (useCompare.getState().focused[id] === "left" && leftEditable ? diff.getOriginalEditor() : diff.getModifiedEditor()).focus();
  };
  useEffect(() => {
    let diff: Api.editor.IStandaloneDiffEditor | null = null;
    let gone = false;
    void loadMonaco().then((monaco) => {
      if (gone || !holder.current) return;
      const { fontSize, wordWrap } = useSettings.getState().settings.editor;
      diff = monaco.editor.createDiffEditor(holder.current, {
        theme: EDITOR_THEME,
        automaticLayout: true,
        editContext: false,
        originalEditable: leftEditable,
        renderSideBySide: true,
        fontSize,
        wordWrap: wordWrap ? "on" : "off",
        minimap: { enabled: false },
      });
      diff.setModel({ original, modified });
      // The place comes back once the differences are known: before, the layout has no gaps yet.
      const place = places.get(id);
      if (place) {
        const once = diff.onDidUpdateDiff(() => {
          once.dispose();
          if (!gone) diff?.restoreViewState(place);
        });
      }
      diff.getOriginalEditor().onDidFocusEditorText(() => setCompareFocus(id, "left"));
      diff.getModifiedEditor().onDidFocusEditorText(() => setCompareFocus(id, "right"));
      diffRef.current = diff;
      if (activeRef.current) focus();
    });
    return () => {
      gone = true;
      diffRef.current = null;
      const place = diff?.saveViewState();
      if (place) places.set(id, place);
      // The models stay: they are the files' own, or freed when the tab closes.
      diff?.setModel(null);
      diff?.dispose();
    };
  }, [id, original, modified, leftEditable]);
  useEffect(() => {
    if (active) focus();
  }, [active]);
  return <div ref={holder} className="min-h-0 flex-1" data-compare-box />;
}

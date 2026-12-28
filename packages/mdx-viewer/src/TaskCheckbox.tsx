import { useContext, useEffect, useRef, useState } from "react";
import { inStaleVersion, type FileRef, type StorageAdapter } from "@filemark/core";
import { TASK_STATE_LABELS, type ExtraTaskState } from "./remarkTaskStates";
import { InPiece, PIECE_TASK_LINE_ATTR } from "./pieceMarks";
import { holdTaskMarks, readMarks, setMark as keepMark } from "./taskMarks";

interface Props extends React.InputHTMLAttributes<HTMLInputElement> {
  file: FileRef;
  storage?: StorageAdapter;
  /** Source line number from remark's AST (passed as a prop only when
   *  the host can resolve it for `<input>` itself — react-markdown's
   *  `node.position` is unreliable for inputs synthesised by remark-gfm,
   *  so the runtime DOM walk to `data-fv-task-line` on the parent `<li>`
   *  is the trusted path. The `<li>` is decorated by TaskItem). */
  line?: number;
  /** A state GFM does not have (see remarkTaskStates). Shown until the reader
   *  ticks the box. */
  "data-fv-state"?: ExtraTaskState;
}


/**
 * Fallback when `line` isn't available from the AST. Scoped to the
 * per-file `.fv-mdx-body` ancestor so document-wide queries can't
 * collide across simultaneously-mounted files.
 */
function indexOfTask(el: HTMLInputElement): number {
  const scope = el.closest(".fv-mdx-body") ?? document;
  const all = scope.querySelectorAll<HTMLInputElement>(
    'input[type="checkbox"][data-fv-task]'
  );
  return Array.from(all).indexOf(el);
}

export function TaskCheckbox({
  file,
  storage,
  line,
  "data-fv-state": state,
  disabled: _disabled, // remark-gfm forces `disabled`; override so users can toggle.
  ...rest
}: Props) {
  // The file's own state. A tick in the page is the reader's mark on top of
  // it, kept apart: when the file changes, the page shows what it says now.
  const inFile = !!rest.checked || !!rest.defaultChecked;
  /** The reader's mark; undefined: as the file says. */
  const [mark, setMark] = useState<boolean | undefined>(undefined);
  const checked = mark ?? inFile;
  const ref = useRef<HTMLInputElement | null>(null);
  /** In a piece of a document still being read: it shows the reader's mark
   *  and changes nothing. */
  const inPiece = useContext(InPiece);

  // Stable identifier for this checkbox in this file. Resolution order:
  //   1. `data-fv-task-line` on the closest `<li>` ancestor — set by
  //      TaskItem from the hast LI's position. Most reliable for
  //      remark-gfm task bullets.
  //   2. The `line` prop (host-supplied, sometimes unreliable for
  //      inputs depending on react-markdown internals).
  //   3. Scoped DOM index — last resort, only for non-task `<input>`s
  //      that somehow flow through here, or hosts without TaskItem.
  // Use a string prefix so JSON storage stays object-shaped instead of
  // turning into an array for integer-only keys.
  const keyOf = (el: HTMLInputElement): string => {
    const attr = inPiece ? PIECE_TASK_LINE_ATTR : "data-fv-task-line";
    const liLine = el.closest(`li[${attr}]`)?.getAttribute(attr);
    if (liLine) {
      const n = parseInt(liLine, 10);
      if (Number.isFinite(n)) return `L${n}`;
    }
    if (inPiece) return "";
    if (typeof line === "number") return `L${line}`;
    const idx = indexOfTask(el);
    return idx >= 0 ? `i${idx}` : "";
  };

  // The document's ticks are shared by all its boxes (see taskMarks).
  useEffect(() => (storage ? holdTaskMarks(storage, file.id) : undefined), [storage, file.id]);

  // Restore the reader's mark once mounted, and again when the file changes.
  // A mark is kept only while it differs from the file: once the file says
  // the same (another program ticked the task too), the mark goes, so the
  // file's next change of this task shows. A change elsewhere in the file
  // leaves it alone.
  useEffect(() => {
    if (!storage) return void setMark(undefined);
    const el = ref.current;
    if (!el) return;
    const k = keyOf(el);
    if (!k) return;
    let cancelled = false;
    void readMarks(storage, file.id).then((marks) => {
      if (cancelled) return;
      const kept = marks[k];
      setMark(kept === undefined || kept === inFile ? undefined : kept);
      if (kept === inFile && !inPiece) void keepMark(storage, file.id, k, undefined, kept);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storage, file.id, line, inFile]);

  const onChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.checked;
    // A version being replaced by a newer one: its line is out of date.
    if (inPiece || inStaleVersion(e.target)) return;
    // Back to what the file says: no mark.
    setMark(next === inFile ? undefined : next);
    if (!storage) return;
    const el = ref.current;
    const k = el && keyOf(el);
    if (!k) return;
    void keepMark(storage, file.id, k, next === inFile ? undefined : next);
  };

  return (
    <input
      {...rest}
      ref={ref}
      type="checkbox"
      data-fv-task=""
      {...(state && !checked && {
        "data-fv-state": state,
        "aria-label": TASK_STATE_LABELS[state],
        title: TASK_STATE_LABELS[state],
      })}
      checked={checked}
      onChange={onChange}
      className={`fv-task ${rest.className ?? ""}`}
    />
  );
}

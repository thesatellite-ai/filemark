import { File, Folder } from "lucide-react";
import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import type { TreeFiles } from "../../host/treeFiles";
import { stopNaming, useTree } from "./treeState";

/** Waits this long after a key before it checks the name. */
const CHECK_MS = 120;

/**
 * The name typed in the tree, in place of a row or as a new row. Checked
 * while typing; Enter or leaving it makes the file, Escape gives up. For a
 * new name of a file, the part before its ending is selected.
 */
export function NameField({ files, padLeft, onDone }: { files: TreeFiles; padLeft: number; onDone(): void }) {
  const naming = useTree((s) => s.naming)!;
  const input = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  const isFolder = naming.kind === "folder" || (naming.kind === "rename" && naming.target.kind === "folder");

  useEffect(() => {
    const field = input.current;
    if (!field) return;
    field.focus({ preventScroll: true });
    const first = naming.kind === "rename" ? naming.target.path.split("/").pop()! : "";
    // Drawn again after a change on disk, with typing done: the caret goes to the end.
    if (field.value !== first) return field.setSelectionRange(field.value.length, field.value.length);
    const dot = field.value.lastIndexOf(".");
    // "notes.md": only "notes" is selected, as in Finder and VS Code.
    field.setSelectionRange(0, !isFolder && dot > 0 ? dot : field.value.length);
    // Only when the field first shows; later draws keep what the user did.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Checks the name a moment after the last key.
  useEffect(() => {
    const draft = naming.draft;
    const timer = window.setTimeout(async () => {
      const error = draft.trim() || naming.kind === "rename" ? await files.checkName(naming, draft) : null;
      const now = useTree.getState().naming;
      if (now && now.draft === draft) useTree.setState({ naming: { ...now, error } });
    }, CHECK_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [naming.draft]);

  const commit = async () => {
    const now = useTree.getState().naming;
    if (!now || busy.current) return;
    const unchanged = now.kind === "rename" && now.draft === now.target.path.split("/").pop();
    if (unchanged || (now.kind !== "rename" && !now.draft.trim())) return finish();
    busy.current = true;
    const error = await files.checkName(now, now.draft);
    if (error) {
      busy.current = false;
      useTree.setState({ naming: { ...now, error } });
      input.current?.focus();
      return;
    }
    const done = await files.commitName(now, now.draft);
    busy.current = false;
    if (done) finish();
  };
  const finish = () => {
    stopNaming();
    onDone();
  };

  return (
    <div className="relative flex min-h-6 w-full items-center gap-1.5 pr-1" style={{ paddingLeft: padLeft }} data-name-field>
      {isFolder ? <Folder className="text-muted-foreground size-3.5 shrink-0" /> : <File className="text-muted-foreground size-3.5 shrink-0" />}
      <input
        ref={input}
        value={naming.draft}
        aria-label={naming.kind === "rename" ? "New name" : naming.kind === "folder" ? "Name of the new folder" : "Name of the new file"}
        aria-invalid={naming.error ? true : undefined}
        spellCheck={false}
        onChange={(e) => {
          const now = useTree.getState().naming;
          if (now) useTree.setState({ naming: { ...now, draft: e.target.value } });
        }}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish();
          }
        }}
        onBlur={() => {
          // A click on the error text, or a change on disk drawing the tree
          // again, must not end it; only leaving for somewhere else does.
          window.setTimeout(() => {
            if (useTree.getState().naming && !document.activeElement?.closest("[data-name-field]")) void commit();
          }, 0);
        }}
        className={cn(
          "bg-background text-foreground min-w-0 flex-1 rounded-sm border px-1 py-0.5 text-[13px] leading-tight outline-none focus:ring-1",
          naming.error ? "border-destructive focus:ring-destructive" : "border-input focus:ring-ring",
        )}
      />
      {naming.error && (
        <div role="alert" className="bg-popover text-destructive border-destructive absolute inset-x-1 top-full z-20 mt-0.5 rounded-sm border px-1.5 py-1 text-[12px] leading-snug shadow-sm" style={{ left: padLeft }}>
          {naming.error}
        </div>
      )}
    </div>
  );
}

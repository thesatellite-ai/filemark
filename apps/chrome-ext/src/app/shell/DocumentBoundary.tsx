import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useLibrary, type LibraryState } from "../store";
import { PartBoundary } from "./PartBoundary";

interface Props {
  /** A new value draws the document again: another file, view or version. */
  resetKey: string;
  /** How the pane shows the document, so it offers the raw text only when
   *  that is not it. Left out: the view mode setting. */
  view?: LibraryState["viewMode"];
  children: ReactNode;
}

/** The viewer, kept from taking the whole window down with one document. */
export function DocumentGuard({
  fileId,
  view,
  children,
}: {
  fileId: string | null;
  view?: LibraryState["viewMode"];
  children: ReactNode;
}) {
  const setting = useLibrary((s) => s.viewMode);
  const shown = view ?? setting;
  const resetKey = useLibrary((s) => `${fileId}:${shown}:${fileId ? (s.fileRevs[fileId] ?? 0) : 0}:${s.sessionRev}`);
  return (
    <DocumentBoundary resetKey={resetKey} view={shown}>
      {children}
    </DocumentBoundary>
  );
}

/**
 * A document that fails to draw shows what happened in its own place. The
 * window, the bars and the other tabs go on working.
 */
export function DocumentBoundary({ resetKey, view, children }: Props) {
  const setting = useLibrary((s) => s.viewMode);
  const raw = (view ?? setting) === "raw";
  return (
    <PartBoundary
      name="This document"
      resetKey={resetKey}
      note="It is tried again when the file changes. Other tabs are not affected."
      actions={
        !raw && (
          <Button variant="outline" size="sm" onClick={() => useLibrary.getState().setViewMode("raw")}>
            Show raw text
          </Button>
        )
      }
    >
      {children}
    </PartBoundary>
  );
}

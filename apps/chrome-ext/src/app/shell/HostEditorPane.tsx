import { useEffect } from "react";
import { getHost, type PaneSide } from "../host";
import { settleLater } from "../renderGuard";

/**
 * The host's editor, shown in place of the Viewer. The Viewer settles the
 * render guard once a document is drawn; a file shown here must settle it
 * too, or the next start takes it for one that froze the window.
 */
export function HostEditorPane({ fileId, side, active }: { fileId: string; side: PaneSide; active: boolean }) {
  const Editor = getHost().editor?.Editor;
  useEffect(() => settleLater(fileId), [fileId]);
  return Editor ? <Editor fileId={fileId} side={side} active={active} /> : null;
}

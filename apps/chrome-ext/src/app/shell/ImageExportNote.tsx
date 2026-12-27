import { X } from "lucide-react";
import { useEffect } from "react";
import { useImageExport } from "../imageExport";

/** Long enough to read which images were skipped, and why. */
const READ_MS = 5000;
const READ_MS_PER_LETTER = 50;

/** Says how "Export all images" goes, at the bottom of the document. */
export function ImageExportNote() {
  const { text, busy } = useImageExport();
  const close = (): void => useImageExport.setState({ text: null });
  useEffect(() => {
    if (!text || busy) return;
    const timer = setTimeout(close, READ_MS + text.length * READ_MS_PER_LETTER);
    return () => clearTimeout(timer);
  }, [text, busy]);
  if (!text) return null;
  return (
    <div
      role="status"
      data-image-export={busy ? "busy" : "done"}
      className="bg-popover text-popover-foreground absolute inset-x-0 bottom-4 z-40 mx-auto flex w-fit max-w-[min(36rem,calc(100%-6rem))] items-start gap-2 rounded-md border px-3 py-2 text-xs shadow-md"
    >
      <span className="min-w-0 break-words">{text}</span>
      {!busy && (
        <button type="button" onClick={close} aria-label="Close" className="text-muted-foreground hover:text-foreground mt-0.5 cursor-pointer">
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

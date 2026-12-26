import { X } from "lucide-react";
import { useWindow } from "./windowState";

export function Notice() {
  const text = useWindow((s) => s.notice);
  const dismiss = useWindow((s) => s.dismissNotice);
  if (!text) return null;
  return (
    <div
      role="status"
      className="bg-popover text-popover-foreground fixed bottom-4 left-1/2 z-[60] flex max-w-[min(90vw,560px)] -translate-x-1/2 items-start gap-2 rounded-md border px-3 py-2 text-[13px] shadow-lg"
    >
      <span className="min-w-0 break-words">{text}</span>
      <button type="button" onClick={dismiss} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground mt-0.5">
        <X className="size-3.5" />
      </button>
    </div>
  );
}

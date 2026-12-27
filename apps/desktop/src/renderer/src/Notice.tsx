import { X } from "lucide-react";
import { useWindow } from "./windowState";

/** The messages at the bottom of the window, newest lowest. */
export function Notice() {
  const notices = useWindow((s) => s.notices);
  const dismiss = useWindow((s) => s.dismissNotice);
  if (notices.length === 0) return null;
  return (
    <div data-notices className="fixed bottom-4 left-1/2 z-[60] flex max-w-[min(90vw,560px)] -translate-x-1/2 flex-col items-center gap-2">
      {notices.map((n) => (
        <div
          key={n.id}
          role="status"
          className="bg-popover text-popover-foreground flex max-w-full items-start gap-2 rounded-md border px-3 py-2 text-[13px] shadow-lg"
        >
          <span className="min-w-0 break-words">{n.text}</span>
          <button type="button" onClick={() => dismiss(n.id)} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground mt-0.5">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

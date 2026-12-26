import { useState } from "react";

/** Enter or leaving the field saves, Esc cancels. */
export function RenameInput({ value, onDone }: { value: string; onDone: (next: string | null) => void }) {
  const [draft, setDraft] = useState(value);
  return (
    <input
      autoFocus
      value={draft}
      aria-label="Project name"
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onDone(draft)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") onDone(draft);
        if (e.key === "Escape") onDone(null);
      }}
      className="border-input bg-background text-foreground focus:ring-ring h-6 w-full min-w-0 rounded-sm border px-1.5 text-[13px] outline-none focus:ring-1"
    />
  );
}

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { CaseSensitive, ChevronDown, ChevronUp, Regex, WholeWord, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { closeFind, setQuery, step, toggleOption, useFind, viewerRoot } from "./findInPage";
import { commandKey, optionKey, optionOf, withKeys } from "./keyHints";

function Toggle({ on, title, onClick, children }: { on: boolean; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-sm transition-colors",
        on ? "bg-primary/15 text-primary ring-primary/40 ring-1" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function IconButton({ title, onClick, disabled, children }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-6 shrink-0 items-center justify-center rounded-sm disabled:pointer-events-none disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function countText(count: number, current: number, truncated: boolean, loading: boolean, query: string): string {
  if (!query) return "";
  // A long file still being read: the count is of the part read so far.
  if (!count) return loading ? "None yet" : "No results";
  return `${current + 1} of ${count}${truncated || loading ? "+" : ""}`;
}

/** Top and height of the viewer inside its column, so the bar and the marks
 *  sit on it whatever is above it (tabs, banners). */
function useViewerBox(open: boolean): { top: number; height: number } {
  const [box, setBox] = useState({ top: 0, height: 0 });
  useLayoutEffect(() => {
    if (!open) return;
    const root = viewerRoot();
    if (!root) return;
    const measure = () => setBox({ top: root.offsetTop, height: root.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (root.parentElement) observer.observe(root.parentElement);
    return () => observer.disconnect();
  }, [open]);
  return box;
}

/** Find in page, `⌘F`: the bar at the top right and the marks on the scroll bar. */
export function FindBar() {
  const { open, query, options, count, current, truncated, loading, error, wantFocus, marks } = useFind();
  const input = useRef<HTMLInputElement>(null);
  const box = useViewerBox(open);

  useEffect(() => {
    if (!open || !wantFocus) return;
    input.current?.focus();
    input.current?.select();
    useFind.setState({ wantFocus: false });
  }, [open, wantFocus]);

  // Esc closes the bar also when the focus is not in it: after a jump to a
  // match, a click in the page, or a bar opened from outside (`find --show`).
  // A field, dialog or menu that has the focus takes Esc first.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const at = e.target instanceof Element ? e.target : null;
      if (at?.closest("input,textarea,select,[contenteditable=''],[contenteditable=true],[role=dialog],[role=menu],[role=listbox]")) return;
      e.preventDefault();
      closeFind();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!open) return null;
  return (
    <>
      <div
        role="search"
        aria-label="Find in page"
        style={{ top: box.top + 8 }}
        className="bg-popover text-popover-foreground absolute right-5 z-30 flex max-w-[calc(100%-2.5rem)] items-center gap-1 rounded-md border p-1 shadow-md"
      >
        <input
          ref={input}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void step(e.shiftKey ? -1 : 1);
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              closeFind();
            } else if (optionOf(e)) {
              e.preventDefault();
              toggleOption(optionOf(e)!);
            }
          }}
          placeholder="Find"
          aria-label="Find"
          spellCheck={false}
          className={cn(
            "bg-background h-6 w-52 min-w-12 shrink rounded-sm border px-2 text-[13px] outline-none focus-visible:ring-ring/50 focus-visible:ring-2",
            error && "border-destructive",
          )}
        />
        <Toggle on={options.matchCase} title={withKeys("Match case", optionKey("matchCase"))} onClick={() => toggleOption("matchCase")}>
          <CaseSensitive className="size-4" />
        </Toggle>
        <Toggle on={options.wholeWord} title={withKeys("Whole word", optionKey("wholeWord"))} onClick={() => toggleOption("wholeWord")}>
          <WholeWord className="size-4" />
        </Toggle>
        <Toggle on={options.regex} title={withKeys("Regular expression", optionKey("regex"))} onClick={() => toggleOption("regex")}>
          <Regex className="size-4" />
        </Toggle>
        <span
          role="status"
          title={error ?? (loading ? "The file is still loading: more may be found" : undefined)}
          className={cn("min-w-[72px] px-1 text-center text-[12px] tabular-nums", error ? "text-destructive max-w-52 truncate" : count || loading ? "text-muted-foreground" : "text-destructive")}
        >
          {error ? (error.startsWith("This regular expression is not valid") ? "Not valid" : "Too slow") : countText(count, current, truncated, loading, query)}
        </span>
        <IconButton title={withKeys("Previous match", commandKey("find-previous"), "⇧Enter")} disabled={!count} onClick={() => void step(-1)}>
          <ChevronUp className="size-4" />
        </IconButton>
        <IconButton title={withKeys("Next match", commandKey("find-next"), "Enter")} disabled={!count} onClick={() => void step(1)}>
          <ChevronDown className="size-4" />
        </IconButton>
        <IconButton title="Close (Esc)" onClick={closeFind}>
          <X className="size-4" />
        </IconButton>
      </div>
      {error && (
        <div style={{ top: box.top + 44 }} className="bg-popover text-destructive absolute right-5 z-30 max-w-96 rounded-md border px-2 py-1 text-[12px] shadow-md">
          {error}
        </div>
      )}
      {/* Where the matches are, over the scroll bar. */}
      <div aria-hidden style={{ top: box.top, height: box.height }} className="pointer-events-none absolute right-0 z-20 w-2.5">
        {marks.map((at) => (
          <div key={at} style={{ top: `calc(${at * 100}% - 1px)`, background: "var(--fv-find-mark)" }} className="absolute inset-x-0.5 h-[3px] rounded-full" />
        ))}
      </div>
    </>
  );
}

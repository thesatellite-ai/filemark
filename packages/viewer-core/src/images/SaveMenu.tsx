import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { drawingFile } from "./page";
import { getImageSaver } from "./saver";
import { EXPORT_SKIP_ATTR, type DrawingFormat } from "./types";

type Action = DrawingFormat | "copy";

const ROWS: { action: Action; label: string; done: string }[] = [
  { action: "svg", label: "Save as SVG", done: "Saved" },
  { action: "png", label: "Save as PNG", done: "Saved" },
  { action: "copy", label: "Copy PNG", done: "Copied" },
];
/** How long a row says it worked before the menu closes. */
const DONE_MS = 900;
/** Between the button and the menu, and the menu and the edge of the window. */
const GAP = 4;
const EDGE = 8;

/** A key pressed here is not for the diagram or its full screen around it. */
const keepKeys = (e: KeyboardEvent): void => e.stopPropagation();

/**
 * The Export button of one diagram or chart, for the toolbar it already has.
 * `target` gives the element marked with `visualProps()`.
 */
export function SaveMenu({
  target,
  className,
  children = "Export",
}: {
  target: () => Element | null;
  /** How the buttons of that toolbar look. */
  className?: string;
  children?: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [done, setDone] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  // It scrolls with nothing, so it closes when what it belongs to moves.
  useEffect(() => {
    if (!open) return;
    const close = (e: Event): void => {
      if (!(e.target instanceof Node && menu.current?.contains(e.target))) menu.current?.hidePopover();
    };
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  if (!getImageSaver()) return null;

  const place = (): void => {
    const at = button.current?.getBoundingClientRect();
    const box = menu.current;
    if (!at || !box) return;
    const { width, height } = box.getBoundingClientRect();
    const below = at.bottom + GAP;
    const fits = below + height + EDGE <= window.innerHeight;
    box.style.top = `${Math.max(EDGE, fits ? below : at.top - GAP - height)}px`;
    box.style.left = `${Math.max(EDGE, Math.min(at.right - width, window.innerWidth - width - EDGE))}px`;
  };

  const run = async (action: Action): Promise<void> => {
    const el = target();
    const saver = getImageSaver();
    if (!el || !saver || busy) return;
    clearTimeout(timer.current);
    setBusy(action);
    setDone(null);
    setError(null);
    try {
      if (saver.ready && !(await saver.ready(action === "copy" ? "copy" : "save"))) {
        menu.current?.hidePopover();
        return;
      }
      // The clipboard is asked right away: the browser only allows it in the click.
      if (action === "copy") await saver.copy(drawingFile(el, "png").then((f) => f.blob));
      else {
        const file = await drawingFile(el, action);
        if ((await saver.save([file], file.name)) === null) {
          menu.current?.hidePopover();
          return;
        }
      }
      setDone(action);
      timer.current = setTimeout(() => menu.current?.hidePopover(), DONE_MS);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <span className="contents" onKeyDown={keepKeys} {...{ [EXPORT_SKIP_ATTR]: "" }}>
      <button
        ref={button}
        type="button"
        className={className}
        popoverTarget={id}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Save this drawing as SVG or PNG, or copy it"
      >
        {children}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="menu"
        aria-label="Export"
        onToggle={(e) => {
          const now = e.newState === "open";
          setOpen(now);
          if (now) place();
          else {
            setDone(null);
            setError(null);
          }
        }}
        className="fixed inset-auto m-0 w-36 rounded-md border border-border bg-popover p-1 text-left text-xs font-normal normal-case text-popover-foreground shadow-md"
      >
        {ROWS.map(({ action, label, done: doneLabel }) => (
          <button
            key={action}
            type="button"
            role="menuitem"
            disabled={busy !== null}
            onClick={() => void run(action)}
            className="flex w-full cursor-pointer items-center rounded-sm px-2 py-1 text-left hover:bg-accent hover:text-accent-foreground disabled:opacity-60"
          >
            {busy === action ? "Working…" : done === action ? doneLabel : label}
          </button>
        ))}
        {error && (
          <p role="alert" className="m-0 px-2 py-1 text-[11px] leading-snug text-destructive">
            {error}
          </p>
        )}
      </div>
    </span>
  );
}

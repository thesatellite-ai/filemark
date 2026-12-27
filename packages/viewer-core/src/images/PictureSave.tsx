import { useEffect, useRef, useState, type RefObject } from "react";
import { pictureFile } from "./page";
import { getImageSaver } from "./saver";
import { EXPORT_SKIP_ATTR, VISUAL_ATTR } from "./types";

/** The button would cover a smaller picture. */
const MIN_WIDTH = 64;
const MIN_HEIGHT = 48;
const INSET = 6;
const DONE_MS = 1200;
const FAILED_MS = 4000;

/**
 * A save button over the picture the pointer is on. One for the whole
 * document, over the page and not in it, so no picture's layout changes.
 */
export function PictureSave({ within }: { within: RefObject<HTMLElement | null> }) {
  const button = useRef<HTMLButtonElement>(null);
  const image = useRef<HTMLImageElement | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [note, setNote] = useState<string | null>(null);
  const enabled = getImageSaver() !== null;

  useEffect(() => {
    const root = within.current;
    if (!root || !enabled) return;
    const hide = (): void => {
      image.current = null;
      setNote(null);
      if (button.current?.matches(":popover-open")) button.current.hidePopover();
    };
    const over = (e: Event): void => {
      const el = e.target;
      if (el === button.current) return;
      if (!(el instanceof HTMLImageElement) || el.closest(`[${VISUAL_ATTR}],[${EXPORT_SKIP_ATTR}]`)) return hide();
      const box = el.getBoundingClientRect();
      if (!el.naturalWidth || box.width < MIN_WIDTH || box.height < MIN_HEIGHT || !button.current) return hide();
      if (image.current === el) return;
      image.current = el;
      setNote(null);
      const { style } = button.current;
      style.top = `${Math.max(box.top, 0) + INSET}px`;
      style.right = `${Math.max(document.documentElement.clientWidth - box.right, 0) + INSET}px`;
      if (!button.current.matches(":popover-open")) button.current.showPopover();
    };
    const out = (e: PointerEvent): void => {
      if (e.relatedTarget !== button.current && !(e.relatedTarget instanceof Node && root.contains(e.relatedTarget))) hide();
    };
    root.addEventListener("pointerover", over);
    root.addEventListener("pointerout", out);
    window.addEventListener("scroll", hide, true);
    return () => {
      clearTimeout(timer.current);
      root.removeEventListener("pointerover", over);
      root.removeEventListener("pointerout", out);
      window.removeEventListener("scroll", hide, true);
    };
  }, [within, enabled]);

  if (!enabled) return null;

  const say = (text: string, ms: number): void => {
    setNote(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(null), ms);
  };
  const save = async (): Promise<void> => {
    const saver = getImageSaver();
    const el = image.current;
    if (!el || !saver) return;
    try {
      if (saver.ready && !(await saver.ready("save"))) return;
      const file = await pictureFile(el, saver.readPicture?.bind(saver));
      if ((await saver.save([file], file.name)) !== null) say("Saved", DONE_MS);
    } catch (e) {
      say(e instanceof Error ? e.message : String(e), FAILED_MS);
    }
  };

  return (
    <button
      ref={button}
      type="button"
      popover="manual"
      onClick={() => void save()}
      title="Save this picture as it is"
      className="fixed inset-auto m-0 max-w-64 cursor-pointer rounded-md border border-border bg-popover px-2 py-1 text-left text-[11px] font-medium text-popover-foreground shadow-sm hover:bg-accent hover:text-accent-foreground"
      {...{ [EXPORT_SKIP_ATTR]: "" }}
    >
      {note ?? "Save picture"}
    </button>
  );
}

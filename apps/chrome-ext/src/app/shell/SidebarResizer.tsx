import { useCallback, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { SIDEBAR_DEFAULT_WIDTH, useLibrary } from "../store";

/**
 * The drag handle on the right edge of a panel: the sidebar, or a host's side
 * panel. It stands where the panel's border would be.
 *
 * Drag → `setWidth` (which clamps and saves). Double-click → `defaultWidth`.
 *
 * The handle is full-height + has an extended invisible hit area on the
 * right edge so the user doesn't have to pixel-hunt. While dragging, a
 * see-through layer over the whole window shows the resize cursor and keeps
 * text from being selected; it is removed on pointerup.
 */

/** The layer over the window during a drag. A style on `body` would do the
 *  same, but setting it restyles the whole shown document, which takes a
 *  noticeable pause with a long one. */
function dragLayer(): HTMLDivElement {
  const layer = document.createElement("div");
  layer.style.cssText = "position:fixed;inset:0;z-index:2147483647;cursor:col-resize;user-select:none";
  return document.body.appendChild(layer);
}

interface WidthResizerProps {
  label: string;
  width: number;
  setWidth: (px: number) => void;
  defaultWidth: number;
  className?: string;
}

export function WidthResizer({ label, width, setWidth, defaultWidth, className }: WidthResizerProps) {
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const layerRef = useRef<HTMLDivElement | null>(null);

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      // Only once it moves: a click or double-click stays on the handle.
      layerRef.current ??= dragLayer();
      const dx = e.clientX - drag.startX;
      setWidth(drag.startWidth + dx);
    },
    [setWidth],
  );

  const stopDragging = useCallback(() => {
    dragRef.current = null;
    layerRef.current?.remove();
    layerRef.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", stopDragging);
  }, [onPointerMove]);

  useEffect(() => {
    return () => stopDragging();
  }, [stopDragging]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragRef.current = { startX: e.clientX, startWidth: width };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDragging);
  };

  const onDoubleClick = () => {
    setWidth(defaultWidth);
  };

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      className={cn("group/resizer relative z-10 flex w-px shrink-0 cursor-col-resize touch-none select-none bg-border hover:bg-primary/40 active:bg-primary/60", className)}
    >
      {/* Wider invisible hit zone on the right side so the user doesn't
          have to pixel-target the 1px line. */}
      <span
        aria-hidden
        className="absolute inset-y-0 -right-1 w-2"
      />
    </div>
  );
}

/** The sidebar's. Below `md` the sidebar is a drawer with a fixed width. */
export function SidebarResizer() {
  const width = useLibrary((s) => s.sidebarWidth);
  const setWidth = useLibrary((s) => s.setSidebarWidth);
  return <WidthResizer label="Resize sidebar" width={width} setWidth={setWidth} defaultWidth={SIDEBAR_DEFAULT_WIDTH} className="hidden md:flex" />;
}

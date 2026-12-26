import { useRef } from "react";
import { MIN_PANE_PX, setRatio } from "./split";

/** The line between the two panes. Dragging it shares the width between them;
 *  the share is saved when the drag ends. */
export function SplitDivider() {
  const ref = useRef<HTMLDivElement>(null);
  const shareAt = (x: number): number | null => {
    const left = ref.current?.previousElementSibling?.getBoundingClientRect();
    const right = ref.current?.nextElementSibling?.getBoundingClientRect();
    if (!left || !right || right.right <= left.left) return null;
    const total = right.right - left.left;
    // Too narrow for two such panes: they share it evenly.
    if (total < 2 * MIN_PANE_PX) return 0.5;
    const least = MIN_PANE_PX / total;
    return Math.min(1 - least, Math.max(least, (x - left.left) / total));
  };
  const drag = (e: React.PointerEvent<HTMLDivElement>, done: boolean): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const share = shareAt(e.clientX);
    if (share !== null) setRatio(share, done);
  };
  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label="Drag to share the width between the two sides"
      title="Drag to share the width between the two sides"
      // Above the right side, which comes later and would cover the grab zone.
      // The zone reaches only into the right side's margin, so the left
      // side's scroll bar stays its own.
      className="bg-border hover:bg-primary/40 relative z-20 w-px shrink-0 cursor-col-resize before:absolute before:inset-y-0 before:left-0 before:w-1.5 before:content-['']"
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => drag(e, false)}
      onPointerUp={(e) => drag(e, true)}
    />
  );
}

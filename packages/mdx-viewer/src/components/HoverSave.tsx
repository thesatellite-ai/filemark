import type { RefObject } from "react";
import { SaveMenu } from "@filemark/core";

/** The Export button of a chart without a toolbar, shown while the pointer is
 *  on it. The chart is `relative` and in the group "visual". */
export function HoverSave({ of }: { of: RefObject<Element | null> }) {
  return (
    <SaveMenu
      target={() => of.current}
      className="bg-card text-muted-foreground hover:text-foreground absolute right-1.5 top-1.5 z-10 cursor-pointer rounded-md border px-1.5 py-0.5 text-[10.5px] font-medium opacity-0 transition-opacity focus-visible:opacity-100 aria-expanded:opacity-100 group-hover/visual:opacity-100"
    />
  );
}

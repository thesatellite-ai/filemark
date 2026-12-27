import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { PartBoundary } from "@/app/shell/PartBoundary";
import { CommandPalette } from "./CommandPalette";
import { AddFromGithub } from "./github/AddFromGithub";
import { NewProject } from "./NewProject";
import { useWindow } from "./windowState";

/** The palette and the new project form, in any window. Settings and Help are tabs (pages.tsx). */
export function Overlays() {
  const overlay = useWindow((s) => s.overlay);
  switch (overlay?.kind) {
    case "palette":
      return (
        <Layer title="Command palette" className="top-[12%] block translate-y-0 overflow-hidden p-0 sm:max-w-xl" showCloseButton={false}>
          <CommandPalette key={overlay.page ? "page" : "commands"} page={overlay.page} />
        </Layer>
      );
    case "new-project":
      return (
        <Layer title="New project" className="block p-0 sm:max-w-md">
          <NewProject key={overlay.link} link={overlay.link} />
        </Layer>
      );
    case "github":
      return (
        <Layer title="Add from GitHub" className="block p-0 sm:max-w-md">
          <AddFromGithub key={overlay.link} link={overlay.link} />
        </Layer>
      );
    default:
      return null;
  }
}

function Layer({ title, className, showCloseButton, children }: { title: string; className: string; showCloseButton?: boolean; children: ReactNode }) {
  const close = useWindow((s) => s.closeOverlay);
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className={cn("duration-100", className)}
        showCloseButton={showCloseButton}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          // Closes only this, not also the fullscreen view below it.
          e.stopPropagation();
          close();
        }}
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        {/* A part that cannot be drawn keeps its dialog, so Esc and Close still work. */}
        <PartBoundary name={title} resetKey={title} onClose={close}>
          {children}
        </PartBoundary>
      </DialogContent>
    </Dialog>
  );
}

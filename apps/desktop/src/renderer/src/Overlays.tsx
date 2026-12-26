import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { PartBoundary } from "@/app/shell/PartBoundary";
import { OptionsPanel } from "@/options/OptionsApp";
import { CommandPalette } from "./CommandPalette";
import { HelpPage } from "./HelpPage";
import { NewProject } from "./NewProject";
import { BROWSER_ONLY } from "./settingsSections";
import { useWindow } from "./windowState";

/** The palette, settings, help and the new project form, in any window. */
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
          <NewProject />
        </Layer>
      );
    case "settings":
      return (
        <Layer title="Settings" className="block h-[min(80vh,640px)] overflow-y-auto p-0 sm:max-w-3xl">
          <OptionsPanel key={`${overlay.section}:${overlay.shortcut}`} hidden={BROWSER_ONLY} initial={overlay.section} capture={overlay.shortcut} />
        </Layer>
      );
    case "help":
      return (
        <Layer title="Filemark help" className="flex h-[min(88vh,860px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl">
          <HelpPage topic={overlay.topic} />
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

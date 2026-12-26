import { ChevronsUpDown, SquareTerminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { commandById, runCommand, titleOf } from "./commands";
import { keysOf } from "./keys";
import { useWindow } from "./windowState";

/** The project's name in the title bar. Opens the list of projects. */
export function ProjectSwitcher() {
  const project = useWindow((s) => s.project);
  if (!project) return null;
  const { title, run } = button("switch-project");
  return (
    <button
      type="button"
      title={title}
      onClick={run}
      className="hover:bg-accent hover:text-accent-foreground flex h-7 min-w-12 max-w-[240px] items-center gap-1 rounded-md px-1.5 text-[13px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      <span className="truncate">{project.name}</span>
      <ChevronsUpDown className="text-muted-foreground size-3 shrink-0" />
    </button>
  );
}

export function PaletteButton() {
  const { title, run } = button("palette");
  return (
    <Button variant="ghost" size="sm" className="size-7 p-0" title={title} aria-label={title} onClick={run}>
      <SquareTerminal className="size-4" />
    </Button>
  );
}

function button(id: string): { title: string; run: () => void } {
  const command = commandById(id)!;
  const keys = keysOf(command);
  const title = titleOf(command).replace("…", "");
  return { title: keys.length ? `${title} (${keys[0]})` : title, run: () => void runCommand(command) };
}

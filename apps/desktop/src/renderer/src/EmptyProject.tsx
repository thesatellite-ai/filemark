import { FolderGit2, FolderPlus } from "lucide-react";
import { useLibrary } from "@/app/store";
import { useSettings } from "@/app/settings";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { attempt, bridge } from "./bridge";
import { commandById, titleOf } from "./commands";
import { shownGroup, useGroups } from "./groupState";
import { keysOf } from "./keys";
import { useWindow } from "./windowState";

const SHOWN = ["palette", "go-to-file", "search", "switch-project", "sidebar", "tasks", "help"];

/** Shown when the project has no open tab. */
export function EmptyProject() {
  const empty = useLibrary((s) => Object.keys(s.folders).length === 0);
  const name = useWindow((s) => s.project?.name);
  // Another group than the project's own one says which group is empty and how to fill it.
  const group = useGroups((s) => {
    const g = shownGroup(s);
    return g && g.id !== "default" ? g : undefined;
  });
  // The keys and titles below follow the settings and the open panels.
  useSettings((s) => s.settings);
  useLibrary((s) => `${s.sidebarOpen}${s.tasksOpen}`);
  return (
    <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-4 p-8 text-[13px]">
      {empty ? (
        <>
          <div className="text-center">
            <h1 className="text-foreground text-[15px] font-semibold break-words">{name}</h1>
            <p className="mt-1">Drop folders or files here, or paste a link to GitHub</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" className="h-7 text-xs" onClick={() => void attempt(bridge.pickFolder())}>
              <FolderPlus className="size-3.5" />
              Add folder
            </Button>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => useWindow.getState().show({ kind: "github" })}>
              <FolderGit2 className="size-3.5" />
              From GitHub
            </Button>
          </div>
        </>
      ) : (
        <>
          {group ? (
            <div className="max-w-sm text-center">
              <p>
                <span className="text-foreground font-medium">{group.name}</span> has no tabs yet. Pick a file in the sidebar, or right-click a tab in
                another group to move it here.
              </p>
              {group.locked && <p className="mt-1">It is locked: Save these tabs to the group keeps what you open.</p>}
            </div>
          ) : (
            <p>Pick a file in the sidebar to read it.</p>
          )}
          <dl className="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
            {SHOWN.map((id) => {
              const command = commandById(id)!;
              const [key] = keysOf(command);
              if (!key) return null;
              return (
                <div key={id} className="contents">
                  <dt>
                    <Kbd>{key}</Kbd>
                  </dt>
                  <dd>{titleOf(command).replace("…", "")}</dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
    </div>
  );
}

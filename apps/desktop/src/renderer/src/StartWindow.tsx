import { FolderOpen, LifeBuoy, Pencil, Settings, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { DropZone } from "@/app/shell/DropZone";
import { Button } from "@/components/ui/button";
import type { ProjectListing } from "../../shared/contract";
import { attempt, bridge } from "./bridge";
import { folderPaths, recentProjects, removeProject, renameProject } from "./projects";
import { StartPage } from "./pages";
import { PaletteButton } from "./ProjectSwitcher";
import { RenameInput } from "./RenameInput";
import { NeedsButton } from "./review/NeedsPage";
import { useWindow } from "./windowState";
import { foldName } from "../../shared/sameText";

/** Above this many projects the list gets a filter field. */
const FILTER_FROM = 8;

/** The window without a project: open one, or make one from a folder. */
export function StartWindow() {
  const [projects, setProjects] = useState<ProjectListing[] | null>(null);
  const [query, setQuery] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);

  const show = useWindow((s) => s.show);
  const projectsRev = useWindow((s) => s.projectsRev);
  useEffect(() => void recentProjects().then(setProjects), [projectsRev]);

  const q = foldName(query.trim());
  const shown = (projects ?? []).filter((p) => foldName(`${p.name} ${folderPaths(p)}`).includes(q));

  return (
    <div className="bg-background text-foreground flex h-full flex-col">
      <div className="flex h-11 shrink-0 items-center justify-end gap-1 px-3 [-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag]">
        <NeedsButton />
        <PaletteButton />
        <Button variant="ghost" size="sm" className="size-7 p-0" title="Help" aria-label="Help" onClick={() => show({ kind: "help" })}>
          <LifeBuoy className="size-4" />
        </Button>
        <Button variant="ghost" size="sm" className="size-7 p-0" title="Options" aria-label="Options" onClick={() => show({ kind: "settings" })}>
          <Settings className="size-4" />
        </Button>
      </div>
      <StartPage>
        <div className="mx-auto flex min-h-0 w-full max-w-xl flex-1 flex-col gap-5 px-6 pb-6">
          <div className="border-border flex flex-col items-center gap-3 rounded-lg border border-dashed px-6 py-9 text-center">
            <FolderOpen className="text-muted-foreground size-7" />
            <div>
              <h1 className="text-[15px] font-semibold">Drop a folder to start reading</h1>
              <p className="text-muted-foreground mt-1 text-xs">
                Each folder becomes a project with its own window and tabs. Your files are never changed. You can also paste a link to GitHub.
              </p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" className="h-7 text-xs" onClick={() => show({ kind: "new-project" })}>
                New project
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void attempt(bridge.pickFolder())}>
                Open folder
              </Button>
              <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => show({ kind: "new-project", link: "" })}>
                From GitHub
              </Button>
            </div>
          </div>

          {projects && projects.length > 0 && (
            <section className="flex min-h-0 flex-col gap-1.5">
              <div className="flex h-7 items-center justify-between gap-3">
                <h2 className="text-muted-foreground text-xs font-medium">Recent projects</h2>
                {projects.length >= FILTER_FROM && (
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Find a project…"
                    className="border-input bg-background placeholder:text-muted-foreground/60 focus-visible:border-ring h-6 w-44 rounded-sm border px-2 text-xs outline-none"
                  />
                )}
              </div>
              <ul className="-mx-2 min-h-0 overflow-y-auto">
                {shown.map((p) => (
                  <li key={p.id} className="group hover:bg-accent flex items-center gap-1 rounded-md pr-1.5">
                    {renaming === p.id ? (
                      <div className="flex-1 px-2 py-1.5">
                        <RenameInput
                          value={p.name}
                          onDone={(name) => {
                            setRenaming(null);
                            if (name !== null) void renameProject(p, name);
                          }}
                        />
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="min-w-0 flex-1 px-2 py-1.5 text-left"
                          onClick={() => void attempt(bridge.openProject(p.id))}
                        >
                          <span className="flex items-baseline gap-2 text-[13px] leading-tight font-medium">
                            <span className="truncate">{p.name}</span>
                            {p.open && <span className="text-muted-foreground text-[11px] font-normal">open</span>}
                          </span>
                          <span className="text-muted-foreground block truncate text-[11px]">{folderPaths(p)}</span>
                        </button>
                        <RowButton label={`Rename ${p.name}`} onClick={() => setRenaming(p.id)}>
                          <Pencil className="size-3.5" />
                        </RowButton>
                        <RowButton
                          label={`Remove ${p.name} from Filemark`}
                          onClick={() => void removeProject(p)}
                        >
                          <Trash2 className="size-3.5" />
                        </RowButton>
                      </>
                    )}
                  </li>
                ))}
                {shown.length === 0 && (
                  <li className="text-muted-foreground px-2 py-2 text-xs">No project with that name.</li>
                )}
              </ul>
            </section>
          )}
        </div>
      </StartPage>
      <DropZone />
    </div>
  );
}

function RowButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className="text-muted-foreground hover:text-foreground hover:bg-background flex size-6 items-center justify-center rounded-sm opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
    >
      {children}
    </button>
  );
}

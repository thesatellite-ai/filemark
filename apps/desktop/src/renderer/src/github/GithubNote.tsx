import { FolderGit2 } from "lucide-react";
import { useEffect, useState } from "react";
import { formatRelativeTime } from "@/app/revision/time";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { GithubFolderInfo } from "../../../shared/requests/github";
import { openExternal } from "../host";
import { updateFromGithub, useGithub } from "./state";

/** How often "5m ago" is written again. */
const TICK_MS = 30_000;

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "main", "v2.0", or a commit in its short form. */
const refName = (f: GithubFolderInfo): string => (f.refKind === "commit" ? f.ref.slice(0, 7) : f.ref);

function stateText(f: GithubFolderInfo, now: number): string {
  if (f.busy) return "updating…";
  if (f.edits > 0) return "not updated: you changed files";
  if (f.problem) return "could not update";
  if (f.refKind === "commit") return "one commit";
  return f.updatedAt === null ? "not updated yet" : `updated ${formatRelativeTime(f.updatedAt, Math.max(now, f.updatedAt))}`;
}

/** Under a folder's name in the sidebar: that it comes from GitHub, its branch
 *  and its last update. A click says more and updates it. */
export function GithubNote({ folderId }: { folderId: string }) {
  const f = useGithub((s) => s.folders.find((x) => x.folderId === folderId));
  const now = useNow();
  if (!f) return null;
  const from = [f.repo, f.dir].filter(Boolean).join("/");
  return (
    <Popover>
      <PopoverTrigger
        data-github-note
        title={`From GitHub: ${from}`}
        className="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent mb-0.5 ml-3 flex max-w-[calc(100%-0.75rem)] min-w-0 items-center gap-1.5 rounded-sm px-1.5 py-0.5 text-left text-[11px]"
      >
        <FolderGit2 className="size-3 shrink-0" />
        <span className="max-w-[50%] shrink-0 truncate">{refName(f)}</span>
        <span className={cn("truncate", !f.busy && f.problem && "text-destructive")}>· {stateText(f, now)}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-80 flex-col gap-3 p-3 text-xs">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted-foreground">
          <dt>From</dt>
          <dd className="font-medium">{from}</dd>
          <dt>{{ branch: "Branch", tag: "Tag", commit: "Commit" }[f.refKind]}</dt>
          <dd>
            {refName(f)}
            {f.commit && f.refKind !== "commit" && <span className="text-muted-foreground"> at {f.commit}</span>}
          </dd>
          {f.account && (
            <>
              <dt>Reached with</dt>
              <dd>{f.account}</dd>
            </>
          )}
          <dt>Kept in</dt>
          <dd className="select-text">{f.path}</dd>
        </dl>
        {f.problem && <p className="text-destructive max-h-40 overflow-y-auto break-words whitespace-pre-line">{f.problem}</p>}
        <div className="flex justify-end gap-2">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => openExternal(f.url)}>
            Open on GitHub
          </Button>
          {f.refKind !== "commit" && (
            <Button size="sm" className="h-7 text-xs" disabled={f.busy} onClick={() => void updateFromGithub(folderId)}>
              {f.busy ? "Updating…" : "Update now"}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

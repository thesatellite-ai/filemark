import { FolderGit2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { GithubJob } from "../../../shared/requests/github";
import { attempt, bridge } from "../bridge";
import { useGithub } from "./state";

/** The links being added, each on a card in the corner. The window stays usable. */
export function GithubJobs() {
  const jobs = useGithub((s) => s.jobs);
  if (jobs.length === 0) return null;
  return (
    <div className="fixed right-4 bottom-4 z-40 flex max-h-[60vh] w-72 max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto" aria-label="From GitHub">
      {jobs.map((job) => (
        <Card key={job.id} job={job} />
      ))}
    </div>
  );
}

function Card({ job }: { job: GithubJob }) {
  const { id, title, step, percent, error } = job;
  const call = (cmd: "retry" | "cancel") => () => void attempt(bridge.github({ cmd, job: id }));
  return (
    <div role={error ? "alert" : "status"} data-github-job className="bg-popover text-popover-foreground flex shrink-0 flex-col gap-2 rounded-md border p-3 text-xs shadow-lg">
      <div className="flex items-center gap-2 text-[13px] font-medium">
        <FolderGit2 className="text-muted-foreground size-3.5 shrink-0" />
        <span className="truncate" title={title}>
          {title}
        </span>
      </div>
      {error ? (
        <p className="text-destructive break-words whitespace-pre-line">{error}</p>
      ) : (
        <>
          <div className="text-muted-foreground flex justify-between gap-2">
            <span className="truncate">{step}</span>
            {percent !== null && <span className="tabular-nums">{percent}%</span>}
          </div>
          <div role="progressbar" aria-label={step} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined} className="bg-muted h-1 overflow-hidden rounded-full">
            <div className={cn("bg-primary h-full rounded-full transition-[width]", percent === null && "animate-pulse")} style={{ width: `${percent ?? 100}%` }} />
          </div>
        </>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={call("cancel")}>
          {error ? "Dismiss" : "Cancel"}
        </Button>
        {error && (
          <Button size="sm" className="h-6 px-2 text-xs" onClick={call("retry")}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

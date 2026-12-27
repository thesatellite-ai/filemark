import { Files, FileDiff, FilePlus2, Inbox, MessageSquareText, X } from "lucide-react";
import { useEffect, useState, type ComponentType } from "react";
import { Button } from "@/components/ui/button";
import type { NeedRow } from "../../../shared/requests/review";
import { commandById, runCommand, titleOf } from "../commands";
import { ago } from "./ago";
import { clearNeed, forgetRows, loadNeeds, openNeed, useNeeds } from "./needs";
import { plural } from "./state";

const ICONS: Record<NeedRow["kind"], ComponentType<{ className?: string }>> = { review: MessageSquareText, changed: FileDiff, added: FilePlus2, together: Files };
/** The ages stay true while the page is left open. */
const AGE_MS = 30_000;

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** In the top bar, only while something waits. */
export function NeedsButton() {
  const count = useNeeds((s) => s.count);
  const command = commandById("needs-you");
  if (!count || !command) return null;
  const title = `${titleOf(command)}: ${plural(count, "thing")}`;
  return (
    <Button variant="ghost" size="sm" className="h-7 gap-1 px-1.5 text-xs tabular-nums" title={title} aria-label={title} data-needs-button onClick={() => runCommand(command)}>
      <Inbox className="size-4" />
      {count > 99 ? "99+" : count}
    </Button>
  );
}

/** Every review asked for and every file changed since it was read, in all projects. */
export function NeedsPage() {
  const { rows, looking } = useNeeds();
  const [, tick] = useState(0);
  useEffect(() => {
    void loadNeeds(true);
    const timer = window.setInterval(() => tick((n) => n + 1), AGE_MS);
    return () => {
      window.clearInterval(timer);
      forgetRows();
    };
  }, []);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]" data-page="needs">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-[12px]">
        <span className="text-muted-foreground min-w-0 flex-1 truncate" role="status">
          {looking && !rows ? "Looking…" : rows?.length ? `${plural(rows.length, "thing")} in all projects, newest first` : ""}
        </span>
        {rows && rows.length > 0 && (
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" title="Takes everything out of this list; nothing is accepted or answered" onClick={() => void clearNeed(null)}>
            Clear all
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {rows?.length === 0 && (
          <p className="text-muted-foreground px-4 py-8 text-center">
            Nothing needs you. Files an agent asks you to review, and files changed outside Filemark since you last read them, show here from every project.
          </p>
        )}
        <ul>{rows?.map((row) => <Need key={row.id} row={row} />)}</ul>
      </div>
    </div>
  );
}

function Need({ row }: { row: NeedRow }) {
  const Icon = ICONS[row.kind];
  const [first] = row.files;
  const several = row.count > 1;
  return (
    <li data-need={row.id} className="border-border/60 border-b last:border-b-0">
      <div className="hover:bg-accent/50 group flex items-center gap-2 pr-2">
        <button type="button" onClick={() => void openNeed(row, first?.file ?? null)} title={first?.path} className="flex h-9 min-w-0 flex-1 items-center gap-2 pl-3 text-left">
          <Icon className="text-muted-foreground size-4 shrink-0" />
          <span className="max-w-[40%] shrink-0 truncate font-medium">
            {first ? nameOf(first.path) : ""}
            {several && row.kind === "review" && <span className="text-muted-foreground font-normal"> and {row.count - 1} more</span>}
          </span>
          <span className="text-muted-foreground min-w-0 flex-1 truncate">{row.reason}</span>
          <span className="text-muted-foreground shrink-0 text-[12px]">{row.project}</span>
          <span className="text-muted-foreground w-16 shrink-0 text-right text-[12px] tabular-nums">{ago(row.at)}</span>
        </button>
        <button type="button" title="Clear: takes it out of this list only" aria-label={`Clear ${first ? nameOf(first.path) : row.reason}`} onClick={() => void clearNeed(row.id)} className="text-muted-foreground hover:bg-muted hover:text-foreground grid size-6 shrink-0 place-items-center rounded">
          <X className="size-3.5" />
        </button>
      </div>
      {several && (
        <ul className="pb-1.5 pl-9 pr-3">
          {row.files.map((f) => (
            <li key={f.path}>
              <button type="button" onClick={() => void openNeed(row, f.file)} title={f.path} className="text-muted-foreground hover:text-foreground block h-6 max-w-full truncate text-left text-[12px]">
                {f.file.relPath}
              </button>
            </li>
          ))}
          {row.count > row.files.length && <li className="text-muted-foreground h-6 text-[12px]">and {(row.count - row.files.length).toLocaleString()} more</li>}
        </ul>
      )}
    </li>
  );
}

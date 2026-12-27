import { create } from "zustand";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import type { EntryChange } from "../../shared/requests/edit";
import type { LinksUpdate, PathMove } from "../../shared/requests/links";
import { attempt, bridge } from "./bridge";
import { useWindow } from "./windowState";

/**
 * After a rename or move in this window: "Update 4 links in 3 files?", with
 * the list, before anything is written. Main works the links out again when
 * the user agrees, so what is written always matches the disk at that moment.
 */

interface LinkUpdateState {
  ask: { moves: PathMove[]; found: LinksUpdate } | null;
}

export const useLinkUpdate = create<LinkUpdateState>(() => ({ ask: null }));

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Called with what a rename, move, undo or redo did; asks only when links point at the old places. */
export async function askToUpdateLinks(changes: EntryChange[]): Promise<void> {
  const moves = changes.flatMap((ch) => (ch.op === "moved" ? [{ from: ch.from.path, to: ch.to.path }] : []));
  if (!moves.length) return;
  const found = await attempt(bridge.links({ cmd: "moved", moves }));
  if (!found?.files.length) return;
  useLinkUpdate.setState({ ask: { moves, found } });
}

/** A path inside the project as its folders show it; else as it is. */
function shortPath(path: string): string {
  const folders = useWindow.getState().project?.folders ?? [];
  const folder = folders.filter((f) => path.startsWith(`${f.path}/`)).sort((a, b) => b.path.length - a.path.length)[0];
  return folder ? path.slice(folder.path.length + 1) : path;
}

export function LinkUpdateQuestion() {
  const ask = useLinkUpdate((s) => s.ask);
  if (!ask) return null;
  const { moves, found } = ask;
  const ready = found.files.filter((f) => !f.skipped);
  const links = ready.reduce((n, f) => n + f.fixes.length, 0);
  const close = async (update: boolean) => {
    useLinkUpdate.setState({ ask: null });
    if (!update) return;
    const done = await attempt(bridge.links({ cmd: "update", moves }));
    if (!done) return;
    const left = done.files.filter((f) => f.skipped);
    const files = done.files.length - left.length;
    const text = done.count ? `Updated ${plural(done.count, "link")} in ${plural(files, "file")}.` : "No links needed a change any more.";
    useWindow.getState().notify(left.length ? `${text} Left alone: ${left.map((f) => `${shortPath(f.path)} (${f.skipped})`).join(", ")}` : text);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && void close(false)}>
      <DialogContent className="sm:max-w-lg" showCloseButton={false} data-link-update>
        <DialogTitle>{links ? `Update ${plural(links, "link")} in ${plural(ready.length, "file")}?` : "Links point at the old place"}</DialogTitle>
        <DialogDescription>These links still point at the old place. Filemark can change them to the new one; nothing else in the files changes.</DialogDescription>
        <ul className="bg-muted/40 max-h-64 overflow-auto rounded-md border p-2 font-mono text-xs" data-link-update-list>
          {found.files.map((f) =>
            f.skipped ? (
              <li key={f.path} className="text-muted-foreground py-0.5">
                {shortPath(f.path)}: left alone, {f.skipped}
              </li>
            ) : (
              f.fixes.map((x) => (
                <li key={`${f.path}:${x.line}:${x.from}`} className="py-0.5 break-all">
                  <span className="text-muted-foreground">
                    {shortPath(f.path)}:{x.line}
                  </span>{" "}
                  {x.from} <span className="text-muted-foreground">→</span> {x.to}
                </li>
              ))
            ),
          )}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => void close(false)}>
            Leave them
          </Button>
          <Button autoFocus disabled={!links} onClick={() => void close(true)}>
            Update links
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

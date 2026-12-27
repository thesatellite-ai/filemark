import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "@/components/ui/dialog";
import { useSettings } from "@/app/settings";
import { trashNow, useFileTree } from "./fileTree";

/** "Move to the Trash?", asked before Delete in the sidebar unless switched off. */
export function TrashQuestion() {
  const ask = useFileTree((s) => s.trashAsk);
  const [noMore, setNoMore] = useState(false);
  if (!ask) return null;
  const { on, back } = ask;
  const first = on[0]!;
  const name = first.path.split("/").pop()!;
  const folders = on.some((t) => t.kind === "folder");
  const close = (move: boolean) => {
    useFileTree.setState({ trashAsk: null });
    setNoMore(false);
    if (move) {
      if (noMore) {
        const { settings, patch } = useSettings.getState();
        void patch({ sidebar: { ...settings.sidebar, askBeforeTrash: false } });
      }
      void trashNow(on);
    }
    back?.focus({ preventScroll: true });
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close(false)}>
      <DialogContent className="sm:max-w-md" showCloseButton={false} data-trash-question>
        <DialogTitle>{on.length === 1 ? `Move "${name}" to the Trash?` : `Move ${on.length} items to the Trash?`}</DialogTitle>
        <DialogDescription>
          {folders ? "Everything inside goes too. " : ""}
          You can put {on.length === 1 ? "it" : "them"} back from the Trash in Finder.
        </DialogDescription>
        <label className="text-muted-foreground flex items-center gap-2 text-sm">
          <input type="checkbox" checked={noMore} onChange={(e) => setNoMore(e.target.checked)} className="accent-primary size-4" />
          Don't ask again
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button variant="destructive" autoFocus onClick={() => close(true)}>
            Move to Trash
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

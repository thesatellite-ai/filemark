import { FolderClosed, FolderPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { bridge } from "./bridge";
import { addToDraft, clearDraft, messageOf, removeFromDraft, useDraft } from "./projectDraft";
import { useWindow } from "./windowState";

/** A name, folders, or both. The project opens in its own window. */
export function NewProject() {
  const { folders, name, existing, problem } = useDraft();
  const close = useWindow((s) => s.closeOverlay);
  const [busy, setBusy] = useState(false);
  const folderName = folders[0]?.name;
  const canSubmit = !busy && (folders.length > 0 || Boolean(name?.trim()));

  useEffect(() => clearDraft, []);

  const pick = async (): Promise<void> => {
    try {
      const picked = await bridge.chooseFolders();
      if (picked.length) await addToDraft(picked);
    } catch (err) {
      useDraft.setState({ problem: messageOf(err) });
    }
  };

  const submit = async (): Promise<void> => {
    if (!canSubmit) return;
    setBusy(true);
    try {
      if (existing) await bridge.openProject(existing.id);
      else await bridge.createProject(folders.map((f) => f.path), name?.trim() || undefined);
      close();
    } catch (err) {
      useDraft.setState({ problem: messageOf(err) });
      setBusy(false);
    }
  };

  return (
    <form
      className="flex flex-col gap-3 p-4 text-[13px]"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h2 aria-hidden className="text-sm font-semibold">
        New project
      </h2>

      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Name</span>
        <input
          autoFocus
          value={name ?? folderName ?? ""}
          placeholder={folderName ?? "Project name"}
          disabled={existing !== null}
          onChange={(e) => useDraft.setState({ name: e.target.value })}
          className="border-input bg-background focus:ring-ring h-7 rounded-md border px-2 outline-none focus:ring-1 disabled:opacity-50"
        />
      </label>

      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Folders (optional)</span>
        <div className="rounded-md border">
          {folders.map((f) => (
            <div key={f.path} className="flex items-center gap-2 border-b py-1 pr-1 pl-2">
              <FolderClosed className="text-muted-foreground size-3.5 shrink-0" />
              <span className="shrink-0">{f.name}</span>
              <span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]" title={f.path}>
                {f.path}
              </span>
              <button
                type="button"
                aria-label={`Leave out ${f.name}`}
                title="Leave out"
                onClick={() => void removeFromDraft(f.path)}
                className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-6 items-center justify-center rounded-sm"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() => void pick()}
            className="hover:bg-accent focus-visible:ring-ring/50 flex h-8 w-full items-center gap-2 rounded-md px-2 text-left outline-none focus-visible:ring-2"
          >
            <FolderPlus className="text-muted-foreground size-3.5" />
            {folders.length === 0 ? "Choose folders, or drop them here…" : "Add another folder…"}
          </button>
        </div>
      </div>

      {existing && (
        <p className="bg-muted rounded-md px-2 py-1.5 text-xs">
          {folders.length === 1 ? "This folder is" : "These folders are"} already in the project <b>{existing.name}</b>.
        </p>
      )}
      {problem && (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={close}>
          Cancel
        </Button>
        <Button type="submit" size="sm" className="h-7 text-xs" disabled={!canSubmit}>
          {existing ? `Open "${existing.name}"` : "Create"}
        </Button>
      </div>
    </form>
  );
}

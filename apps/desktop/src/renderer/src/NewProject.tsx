import { FolderClosed, FolderGit2, FolderPlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { bridge } from "./bridge";
import { isGithubLink } from "../../shared/githubLink";
import { githubHosts } from "./github/state";
import { addLinkToDraft, addToDraft, clearDraft, messageOf, removeFromDraft, removeLinkFromDraft, useDraft } from "./projectDraft";
import { useWindow } from "./windowState";

/** A name, folders, links to GitHub, or all of them. The project opens in its
 *  own window. `given`: a link that was pasted or dropped; "" for a box that
 *  asks for one first. */
export function NewProject({ link: given }: { link?: string }) {
  const { folders, links, name, existing, problem } = useDraft();
  const [typed, setTyped] = useState("");
  const close = useWindow((s) => s.closeOverlay);
  const [busy, setBusy] = useState(false);
  const folderName = folders[0]?.name ?? links[0]?.repo;
  const adds = links.length > 0 || typed.trim() !== "";
  const canSubmit = !busy && (folders.length > 0 || adds || Boolean(name?.trim()));

  useEffect(() => {
    if (given) addLinkToDraft(given);
    return clearDraft;
  }, [given]);

  /** Moves the typed link to the list. False keeps it, with the reason below. */
  const takeTyped = (): boolean => {
    if (!typed.trim()) return true;
    if (!addLinkToDraft(typed)) return false;
    setTyped("");
    return true;
  };

  const pick = async (): Promise<void> => {
    try {
      const picked = await bridge.chooseFolders();
      if (picked.length) await addToDraft(picked);
    } catch (err) {
      useDraft.setState({ problem: messageOf(err) });
    }
  };

  const submit = async (): Promise<void> => {
    if (!canSubmit || !takeTyped()) return;
    setBusy(true);
    try {
      const wanted = useDraft.getState().links.map((l) => l.link);
      if (existing && wanted.length === 0) await bridge.openProject(existing.id);
      else await bridge.createProject(folders.map((f) => f.path), name?.trim() || undefined, wanted);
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
      onPaste={(e) => {
        // A link pasted into the name is meant for the project, not as its name.
        const text = e.clipboardData.getData("text/plain");
        if (isGithubLink(text, githubHosts()) && addLinkToDraft(text)) e.preventDefault();
      }}
    >
      <h2 aria-hidden className="text-sm font-semibold">
        New project
      </h2>

      <label className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Name</span>
        <input
          autoFocus={given !== ""}
          value={name ?? folderName ?? ""}
          placeholder={folderName ?? "Project name"}
          disabled={existing !== null}
          onChange={(e) => useDraft.setState({ name: e.target.value })}
          className="border-input bg-background focus:ring-ring h-7 rounded-md border px-2 outline-none focus:ring-1 disabled:opacity-50"
        />
      </label>

      <div className="flex flex-col gap-1">
        <span className="text-muted-foreground text-xs">Folders and links (optional)</span>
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
          {links.map(({ link, title }) => (
            <div key={link} className="flex items-center gap-2 border-b py-1 pr-1 pl-2">
              <FolderGit2 className="text-muted-foreground size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate" title={title}>
                {title}
              </span>
              <button
                type="button"
                aria-label={`Leave out ${title}`}
                title="Leave out"
                onClick={() => removeLinkFromDraft(link)}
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
          <div className="flex h-8 items-center gap-2 border-t px-2">
            <FolderGit2 className="text-muted-foreground size-3.5 shrink-0" />
            <input
              autoFocus={given === ""}
              value={typed}
              spellCheck={false}
              aria-label="Link to GitHub"
              placeholder={links.length === 0 ? "Paste a link to GitHub…" : "Paste another link to GitHub…"}
              onChange={(e) => {
                setTyped(e.target.value);
                useDraft.setState({ problem: null });
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !typed.trim()) return;
                // Enter puts the link in the list; the next Enter creates.
                e.preventDefault();
                takeTyped();
              }}
              className="placeholder:text-muted-foreground h-7 min-w-0 flex-1 bg-transparent outline-none"
            />
          </div>
        </div>
      </div>

      {existing && (
        <p className="bg-muted rounded-md px-2 py-1.5 text-xs">
          {folders.length === 1 ? "This folder is" : "These folders are"} already in the project <b>{existing.name}</b>.{adds && " The links go there too."}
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
          {existing ? `${adds ? "Add to" : "Open"} "${existing.name}"` : "Create"}
        </Button>
      </div>
    </form>
  );
}

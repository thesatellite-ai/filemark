import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import type { Project } from "../../shared/contract";
import type { EditCall, EditCallAnswer, EntryRef, FolderListing } from "../../shared/requests/edit";
import type { CommandContext } from "../commands/handlers";
import { emptyFolders, walkFolder } from "../files";
import { openTerminal, openWithApp, shareFiles, showInFinder } from "../screen";
import { copyEntries, createEntry, moveEntries, readForEdit, renameEntry, saveText, redoLast, trashEntries, undoLast, unsavedDelete, unsavedGet, unsavedList, unsavedSet } from "./actions";
import { appsFor } from "./openWith";
import { checkedPath } from "./places";
import { folderView, setShowsAll, showsAll } from "./view";

type CallTable = { [K in EditCall["cmd"]]: (call: Extract<EditCall, { cmd: K }>) => Promise<EditCallAnswer[K]> | EditCallAnswer[K] };

/** A window's request to change or read files of its own project. */
export async function editCall<C extends EditCall>(c: CommandContext, project: Project, call: C): Promise<EditCallAnswer[C["cmd"]]> {
  // The table is checked per command above; the lookup by a union key loses that pairing.
  const run = callsFor(c, project)[call.cmd] as (call: EditCall) => unknown;
  return (await run(call)) as EditCallAnswer[C["cmd"]];
}

function callsFor(c: CommandContext, p: Project): CallTable {
  const path = (ref: EntryRef): string => checkedPath(c, ref, p);
  return {
    create: (x) => createEntry(c, p, x.parent, x.name, x.kind, x.text, x.data),
    rename: (x) => renameEntry(c, p, x.entry, x.name),
    move: (x) => moveEntries(c, p, x.entries, x.to),
    copy: (x) => copyEntries(c, p, x.entries, x.to, x.keepBoth),
    duplicate: (x) => copyEntries(c, p, x.entries, null, true),
    trash: (x) => trashEntries(c, p, x.entries, x.recursive),
    undo: () => undoLast(c, p),
    redo: () => redoLast(c, p),
    read: (x) => readForEdit(c, p, x.entry),
    save: (x) => saveText(c, p, x.entry, x.text, x.version),
    "unsaved-get": (x) => unsavedGet(c, p, x.entry),
    "unsaved-set": (x) => (unsavedSet(c, p, x.entry, x.text, x.version), holding(c, p), null),
    "unsaved-delete": (x) => (unsavedDelete(c, p, x.entry), holding(c, p), null),
    "unsaved-list": () => (holding(c, p), unsavedList(c, p)),
    "show-all": (x) => showAll(c, p, x.on),
    listing: () => listing(c, p),
    reveal: (x) => {
      for (const ref of x.entries) showInFinder(path(ref));
      return null;
    },
    terminal: async (x) => (await openTerminal(await folderFor(path(x.entry))), null),
    "open-with-apps": (x) => appsFor(path(x.entry)),
    "open-with": async (x) => (await openWithApp(path(x.entry), x.app), null),
    share: (x) => {
      shareFiles(x.entries.map(path), c.windowOf(p).browser);
      return null;
    },
  };
}

/** The window knows whether it holds unsaved text: its close button shows it, and closing asks. */
function holding(c: CommandContext, p: Project): void {
  c.windows.forProject(p.id)?.holdsUnsaved(unsavedList(c, p).length > 0);
}

/** A file opens Terminal in its own folder. */
export async function folderFor(path: string): Promise<string> {
  return (await stat(path)).isDirectory() ? path : dirname(path);
}

export async function showAll(c: CommandContext, project: Project, on: boolean): Promise<FolderListing[]> {
  setShowsAll(c.state, project.id, on);
  const win = c.windows.forProject(project.id);
  // The window's watchers list again and send the change as files-changed.
  if (win) await Promise.all([...win.watchers.values()].map((w) => w.recheck()));
  return listing(c, project);
}

/** What the sidebar lists now, the same with or without a window. */
export async function listing(c: CommandContext, project: Project): Promise<FolderListing[]> {
  const win = c.windows.forProject(project.id);
  if (win) {
    return (await win.snapshots(project)).map((s) => ({ folderId: s.folder.id, showAll: showsAll(c.state, project.id), files: s.files, emptyFolders: s.emptyFolders ?? [] }));
  }
  return Promise.all(
    project.folders.map(async (folder) => {
      const view = folderView(c.state, project.id, folder.id);
      const walk = await walkFolder(folder, view.all).catch(() => null);
      if (!walk) return { folderId: folder.id, showAll: view.all, files: [], emptyFolders: [] };
      const files = [...walk.files.values()].map(({ ctimeMs: _c, ...f }) => f).sort((a, b) => a.relPath.localeCompare(b.relPath, "en", { numeric: true }));
      const empty = emptyFolders(walk.files.keys(), view.all ? walk.dirs : [...view.kept].filter((d) => walk.dirs.has(d)));
      return { folderId: folder.id, showAll: view.all, files, emptyFolders: empty };
    }),
  );
}

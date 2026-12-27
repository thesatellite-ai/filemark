import type { TreePlace, TreeTarget } from "@/app/host/treeFiles";
import { startNaming } from "@/app/shell/tree/treeState";
import { useLibrary, type LibraryFile } from "@/app/store";
import { attempt, bridge } from "../bridge";
import type { Command } from "../commands";
import type { Choice, ListPage } from "../palette";
import { setSidebar } from "../sidebar";
import { fileTree, menuFor, redo, undo, useFileTree } from "./fileTree";

const activeFile = (): LibraryFile | undefined => {
  const { activeFileId, files } = useLibrary.getState();
  return activeFileId ? files[activeFileId] : undefined;
};
const hasFile = (): boolean => !!activeFile()?.folderId;
const hasFolders = (): boolean => Object.keys(useLibrary.getState().folders).length > 0;
const target = (file: LibraryFile): TreeTarget => ({ kind: "file", folderId: file.folderId!, path: file.path });

/** Where something new goes from the palette: next to the shown file, else the first folder. */
function newPlace(): TreePlace | null {
  const file = activeFile();
  if (file?.folderId) return { folderId: file.folderId, dir: file.path.split("/").slice(0, -1).join("/") };
  const first = Object.keys(useLibrary.getState().folders)[0];
  return first ? { folderId: first, dir: "" } : null;
}

function askNew(kind: "file" | "folder"): void {
  const at = newPlace();
  if (!at) return;
  // The name is typed in the tree.
  setSidebar(true);
  startNaming({ kind, at });
}

/** Runs the menu item `id` on the shown file, as its tab's menu would. */
function onShown(id: string): void {
  const file = activeFile();
  if (!file?.folderId) return;
  menuFor(target(file), "tab")
    .flat()
    .find((item) => item.id === id && !item.disabled)
    ?.run();
}

function openWithPage(): ListPage {
  return {
    placeholder: "Open with which app?",
    empty: "No app opens this kind of file.",
    async load(): Promise<Choice[]> {
      const file = activeFile();
      if (!file?.folderId) return [];
      const entry = { folderId: file.folderId, relPath: file.path };
      const apps = (await attempt(bridge.edit({ cmd: "open-with-apps", entry }))) ?? [];
      return apps.map((app) => ({
        id: app.path,
        title: app.name,
        ...(app.isDefault && { mark: "default" }),
        run: () => void attempt(bridge.edit({ cmd: "open-with", entry, app: app.path })),
      }));
    },
  };
}

/** New, rename, duplicate, delete and the rest, for the shown file. The sidebar menu has them too. */
export const TREE_COMMANDS: Command[] = [
  { id: "new-file", title: "New file…", group: "File", keywords: ["create", "add", "make"], when: hasFolders, run: () => askNew("file") },
  { id: "new-folder", title: "New folder…", group: "File", keywords: ["create", "add", "make", "directory"], when: hasFolders, run: () => askNew("folder") },
  {
    id: "rename-file",
    title: "Rename this file…",
    group: "File",
    keywords: ["name", "move"],
    when: hasFile,
    run() {
      setSidebar(true);
      startNaming({ kind: "rename", target: target(activeFile()!) });
    },
  },
  { id: "duplicate-file", title: "Duplicate this file", group: "File", keywords: ["copy"], when: hasFile, run: () => onShown("duplicate") },
  { id: "trash-file", title: "Move this file to the Trash", group: "File", keywords: ["delete", "remove", "bin"], when: hasFile, run: () => onShown("trash") },
  {
    id: "undo-file-change",
    title: () => useFileTree.getState().undo ?? "Undo the last file change",
    group: "File",
    keywords: ["undo", "rename", "move", "new", "back"],
    when: () => useFileTree.getState().undo !== null,
    run: undo,
  },
  {
    id: "redo-file-change",
    title: () => useFileTree.getState().redo ?? "Redo the last file change",
    group: "File",
    keywords: ["redo", "again", "rename", "move"],
    when: () => useFileTree.getState().redo !== null,
    run: redo,
  },
  { id: "open-in-terminal", title: "Open in Terminal", group: "File", keywords: ["shell", "console", "folder"], when: hasFile, run: () => onShown("terminal") },
  { id: "share-file", title: "Share this file…", group: "File", keywords: ["send", "airdrop", "mail"], when: hasFile, run: () => onShown("share") },
  { id: "open-with", title: "Open this file with…", group: "File", keywords: ["app", "application", "default"], when: hasFile, page: openWithPage },
  {
    id: "show-all-files",
    title: () => (useFileTree.getState().showAll ? "Show only documents in the sidebar" : "Show all files in the sidebar"),
    group: "View",
    keywords: ["hidden", "every", "images", "other files"],
    when: hasFolders,
    run: () => fileTree.setShowAll(!useFileTree.getState().showAll),
  },
];

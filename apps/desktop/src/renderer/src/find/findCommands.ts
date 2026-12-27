import { useLibrary } from "@/app/store";
import type { Command } from "../commands";
import type { Choice, ListPage } from "../palette";
import { openFind, step, useFind } from "./findInPage";
import { closePanel, folderName, hasResults, openFolderSearch, openPanel, stepResult, toggleFoldAll, toggleTree, useSearchPanel } from "./panel";

const hasFile = (): boolean => useLibrary.getState().activeFileId !== null;

/** Every folder of the project and every folder inside them, at any depth,
 *  in sidebar order; the one of the shown file is marked first. */
export function searchFolderPage(): ListPage {
  return {
    placeholder: "Search in which folder?",
    empty: "No folder with that name.",
    load: () => {
      const { folders, files, activeFileId } = useLibrary.getState();
      const shown = activeFileId ? files[activeFileId] : undefined;
      const here = shown?.folderId ? `${shown.folderId}\n${shown.path.split("/").slice(0, -1).join("/")}` : "";
      const dirs = new Map<string, Set<string>>(Object.keys(folders).map((id) => [id, new Set([""])]));
      for (const f of Object.values(files)) {
        const set = f.folderId ? dirs.get(f.folderId) : undefined;
        if (!set) continue;
        for (let at = f.path.indexOf("/"); at !== -1; at = f.path.indexOf("/", at + 1)) set.add(f.path.slice(0, at));
      }
      const choices: Choice[] = [];
      for (const [folderId, set] of dirs) {
        const root = folders[folderId]!.rootPath;
        for (const dir of [...set].sort((a, b) => a.localeCompare(b))) {
          choices.push({
            id: `${folderId}\n${dir}`,
            title: folderName(folderId, dir),
            ...(root && { detail: dir ? `${root}/${dir}` : root }),
            preselect: `${folderId}\n${dir}` === here,
            run: () => openFolderSearch(folderId, dir),
          });
        }
      }
      return choices;
    },
  };
}

/** Find in page and the search panel, as VS Code has them. */
export const FIND_COMMANDS: Command[] = [
  { id: "find", title: "Find in page…", group: "File", codes: ["Mod+KeyF"], keywords: ["search", "text", "this file"], when: hasFile, run: openFind },
  { id: "find-next", title: "Find next", group: "File", codes: ["Mod+KeyG"], repeats: true, when: () => hasFile() && useFind.getState().query !== "", run: () => void step(1) },
  { id: "find-previous", title: "Find previous", group: "File", codes: ["Mod+Shift+KeyG"], repeats: true, when: () => hasFile() && useFind.getState().query !== "", run: () => void step(-1) },
  {
    id: "search-panel",
    title: "Search panel: find in all files…",
    group: "File",
    codes: ["Mod+Shift+KeyF"],
    keywords: ["find", "text", "results", "lines", "grep"],
    when: () => Object.keys(useLibrary.getState().files).length > 0 || useSearchPanel.getState().open,
    // Opens the panel, or puts the cursor back in its field with the text selected.
    run: openPanel,
  },
  {
    id: "search-folder",
    title: "Search in folder…",
    group: "File",
    keywords: ["find", "text", "directory", "inside", "panel"],
    when: () => Object.keys(useLibrary.getState().folders).length > 0,
    // The search panel, limited to one folder at any depth (⇧⌥F on a folder in the sidebar).
    page: searchFolderPage,
  },
  { id: "close-search-panel", title: "Close the search panel", group: "File", keywords: ["hide", "results"], when: () => useSearchPanel.getState().open, run: closePanel },
  { id: "toggle-search-tree", title: "Search results: list or tree", group: "File", keywords: ["view", "folders", "panel"], when: () => useSearchPanel.getState().open, run: toggleTree },
  { id: "fold-results", title: "Search results: fold or unfold all", group: "File", keywords: ["collapse", "expand", "panel"], when: () => useSearchPanel.getState().open && hasResults(), run: toggleFoldAll },
  { id: "next-result", title: "Next search result", group: "File", codes: ["F4"], repeats: true, when: hasResults, run: () => stepResult(1) },
  { id: "previous-result", title: "Previous search result", group: "File", codes: ["Shift+F4"], repeats: true, when: hasResults, run: () => stepResult(-1) },
];

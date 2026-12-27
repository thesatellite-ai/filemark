import { create } from "zustand";
import type { NotesApi } from "./notes";
import type { RevisionApi } from "./revision";

/**
 * What the shell keeps outside the library: the search palette, and handles on
 * the notes and revisions of the active file. Commands that run outside the
 * shell's React tree use it.
 */
interface ShellUi {
  searchOpen: boolean;
  /** Folder the search is limited to. Null = all files. */
  searchScope: string | null;
  /** Several files were dropped in this window: keep the tabs in sight, also over a plain JSON view. */
  droppedSeveral: boolean;
  notes: NotesApi | null;
  revision: RevisionApi | null;
  /** Asks the sidebar to show a folder's filter field and focus it. */
  folderFilter: { folderId: string; rev: number } | null;
  requestFolderFilter(folderId: string): void;
}

export const useShellUi = create<ShellUi>((set, get) => ({
  searchOpen: false,
  searchScope: null,
  droppedSeveral: false,
  notes: null,
  revision: null,
  folderFilter: null,
  requestFolderFilter: (folderId) =>
    set({ folderFilter: { folderId, rev: (get().folderFilter?.rev ?? 0) + 1 } }),
}));

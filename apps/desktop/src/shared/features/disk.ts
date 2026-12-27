import type { Feature } from "./types";

/** Changing files on disk from the terminal; the window's ways are in the editor's entries. */
export const diskFeatures: Feature[] = [
  {
    id: "change-files-from-command-line",
    guide: "edit-files#make-rename-move-and-copy-files",
    area: "Command line",
    title: "Change files from the terminal",
    text: "Make, rename, move, copy and duplicate files and folders, put them in the Trash and take back the last change (a delete too, from the Trash) or do it again. Open tabs, stars and notes follow a rename or move, also in closed projects. Nothing is ever replaced by surprise.",
    cli: ["file new", "file mkdir", "file rename", "file move", "file copy", "file duplicate", "file delete", "file undo", "file redo"],
    since: "0.1.2",
    words: ["mv", "cp", "rm", "touch", "trash", "undo"],
  },
  {
    id: "write-files-from-command-line",
    guide: "edit-files#edit-a-file",
    area: "Command line",
    title: "Write and save from the terminal",
    text: "Pipe text into a file, list the text typed in Filemark and not saved yet, and save, revert, compare or edit a file in its window. A file the window holds unsaved text for is only written with --force, and the window keeps its text.",
    cli: ["file write", "file unsaved", "file edit", "file save", "file revert", "file compare"],
    since: "0.1.2",
    words: ["stdin", "pipe", "unsaved", "diff"],
  },
  {
    id: "files-in-other-apps",
    guide: "edit-files#see-every-file",
    area: "Command line",
    title: "Terminal, other apps and all files",
    text: "Open Terminal in a folder, open a file in another app or list the apps that can, and list every file in the sidebar, not only documents.",
    cli: ["file terminal", "file open-with", "file show-all"],
    since: "0.1.2",
    words: ["open with", "shell", "hidden files"],
  },
];

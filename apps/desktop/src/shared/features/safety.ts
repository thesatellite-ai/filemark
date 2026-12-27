import type { Feature } from "./types";

/** What Filemark promises before it changes a file: the rules every way of changing one keeps. */
export const safetyFeatures: Feature[] = [
  {
    id: "files-stay-safe",
    guide: "getting-started#good-to-know",
    area: "Editing",
    title: "Your files stay safe",
    text: "A file always opens for reading, and nothing is written until you do something that writes: save (or auto save, once you turn it on), new, rename, move, copy, paste, delete, or a link update you said yes to. Nothing is overwritten by surprise: a name that is taken says so, and a pasted or duplicated copy gets \" copy\" in its name. Delete moves to the Mac's Trash. Saving checks the disk first and asks when another app changed the file. Only what you typed changes: line endings, the file's end and its permissions stay. Nothing outside the project's folders can be changed, from the window or from the command line. Text you have not saved is back after a quit or a crash.",
    settings: ["sidebar.ask-before-trash"],
    since: "0.1.2",
    words: ["safe", "safety", "overwrite", "data loss", "trash", "backup", "read only", "permissions", "line endings"],
  },
];

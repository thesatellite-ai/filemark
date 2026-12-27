import type { Feature } from "./types";

/** Features built by content. See types.ts for the format. */
export const contentFeatures: Feature[] = [
  {
    id: "fold-sections",
    guide: "read-documents#move-through-a-long-file",
    area: "Reading",
    title: "Fold sections",
    text: "Hide a section you don't need right now, up to the next heading of the same level. Folds are kept for each file.",
    mouse: "Click the arrow left of a heading; it shows when the pointer is on the heading.",
    commands: ["fold", "unfold", "fold-all", "unfold-all"],
    cli: ["fold list", "fold close", "fold open"],
    tryIt: "fold-all",
    since: "0.1.1",
    words: ["collapse", "expand", "outline", "hide", "heading"],
  },
  {
    id: "reading-place",
    guide: "read-documents#move-through-a-long-file",
    area: "Reading",
    title: "Your place stays put",
    text: "When a file changes on disk, the line you are reading stays where it is, and what changed lights up for a moment. Images and diagrams that load late don't move it either.",
    since: "0.1.1",
    words: ["live reload", "jump", "scroll", "changed", "highlight"],
  },
  {
    id: "contents-follow",
    guide: "read-documents#move-through-a-long-file",
    area: "Reading",
    title: "Contents follow your place",
    text: "The table of contents marks the section you are reading, also while you scroll up, and keeps that heading in sight in a long list.",
    commands: ["contents"],
    since: "0.1.1",
    words: ["toc", "outline", "current heading", "where am I"],
  },
  {
    id: "project-appearance",
    guide: "settings#from-the-terminal",
    area: "Appearance",
    title: "Text size and width per project",
    text: "A project can keep its own text size, text width and zoom. The other windows keep the shared ones.",
    commands: ["own-appearance", "shared-appearance"],
    settings: ["theme.text-size", "theme.width", "theme.github-width"],
    cli: ["settings set", "settings reset"],
    since: "0.1.1",
    words: ["font size", "own", "different", "project", "window"],
  },
];

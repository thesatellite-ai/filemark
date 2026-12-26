import { keepOwnAppearance, keepsOwnAppearance, useSharedAppearance } from "../appearance";
import type { Command } from "../commands";
import { canFold, foldableHeadings, foldReadingSection, foldSections, hasFolds, isFolded } from "./folds";

/** Folding from the palette and the keys, the keys as in VS Code, and the
 *  project's own appearance. */
export const READING_COMMANDS: Command[] = [
  { id: "fold", title: "Fold this section", group: "View", keywords: ["collapse", "heading", "hide"], codes: ["Mod+Alt+BracketLeft"], when: canFold, run: () => foldReadingSection(true) },
  { id: "unfold", title: "Unfold this section", group: "View", keywords: ["expand", "heading", "show"], codes: ["Mod+Alt+BracketRight"], when: hasFolds, run: () => foldReadingSection(false) },
  {
    id: "fold-all",
    title: "Fold all sections",
    group: "View",
    keywords: ["collapse", "headings", "outline"],
    when: () => foldableHeadings().some((h) => !isFolded(h)),
    run: () => foldSections(foldableHeadings(), true),
  },
  { id: "unfold-all", title: "Unfold all sections", group: "View", keywords: ["expand", "headings"], when: hasFolds, run: () => foldSections(foldableHeadings(), false) },
  {
    id: "own-appearance",
    title: "Keep text size, width and zoom for this project",
    group: "Appearance",
    keywords: ["project", "font size", "own", "different"],
    when: () => !keepsOwnAppearance(),
    run: keepOwnAppearance,
  },
  {
    id: "shared-appearance",
    title: "Use the shared text size, width and zoom",
    group: "Appearance",
    keywords: ["project", "font size", "all windows"],
    when: keepsOwnAppearance,
    run: useSharedAppearance,
  },
];

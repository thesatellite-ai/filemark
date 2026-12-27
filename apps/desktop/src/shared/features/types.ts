/**
 * The feature catalogue: one entry for each thing the app can do. The Help
 * page, `filemark features`, `filemark shortcuts` and the "What is new" line
 * are made from it.
 *
 * An entry never repeats a name or a key that lives somewhere else. It points
 * to them by id, and the Help page reads the names and keys from there, so a
 * key changed in Settings shows changed everywhere.
 */

import type { GuidePlace } from "../guideNames";

/** In the order the Help page shows them. */
export const FEATURE_AREAS = [
  "Projects",
  "Tabs and groups",
  "Links",
  "Finding",
  "Reading",
  "Editing",
  "Side by side",
  "Tasks",
  "Notes",
  "Revisions",
  "Tables and data",
  "Diagrams",
  "Appearance",
  "Command line",
  "Agents",
  "The app",
] as const;

export type FeatureArea = (typeof FEATURE_AREAS)[number];

/**
 * A key that works in one place only (the find bar, the sidebar, a dialog), so
 * it is not a palette command. Written as the settings write keys:
 * "Mod+KeyG", "Shift+F4", "ArrowDown", "Escape". "Ctrl+" for ⌃.
 */
export interface PlaceKey {
  keys: string;
  /** What it does there, a few words: "next match". */
  does: string;
  /** A Mac menu key: it works in the whole app, not in one place. */
  menu?: boolean;
}

export interface Feature {
  /** Unique, kebab-case: "tab-groups". */
  id: string;
  area: FeatureArea;
  /** Short name: "Tab groups". */
  title: string;
  /** What it is for, in one or two short sentences. Plain English. */
  text: string;
  /** Where the how-to guides explain it: a guide, or a heading in it (docs/guides). */
  guide: GuidePlace;
  /** How to do it with the mouse, one sentence. Left out when there is no way. */
  mouse?: string;
  /** Palette command ids (renderer/src/commands.ts). Their titles and keys
   *  come from there. */
  commands?: string[];
  /** Keys that work only in one place and are no palette command. */
  keys?: PlaceKey[];
  /** Setting names as `filemark settings list` shows them: "theme.mode". */
  settings?: string[];
  /** Command line commands by their words: "group add", "open". */
  cli?: string[];
  /** The palette command that "Try it" runs after Help closes. Must be one of
   *  `commands`. Left out: no Try it button. */
  tryIt?: string;
  /** The app version that first has it, for "What is new": "0.1.1". */
  since?: string;
  /** More words people may search for. */
  words?: string[];
}

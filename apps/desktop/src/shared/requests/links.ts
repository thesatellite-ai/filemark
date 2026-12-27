import type { FileAddress, OpenTarget } from "../contract";
import type { PathAnswer } from "../linkRules";

/** Links between files, from the command line. */
export type LinksRequest =
  /** `from`: the files that link to it, instead of its own links. */
  | { cmd: "file.links"; path: string; from: boolean }
  | { cmd: "links.check"; project: string }
  /** After `from` was moved or renamed to `to` outside Filemark: the links that
   *  still point at the old place. `dryRun`: only list them. */
  | { cmd: "links.update"; from: string; to: string; dryRun: boolean }
  /** Back (-1) or Forward (1) in the shown group's history. */
  | { cmd: "tab.history"; project: string; step: 1 | -1 };

export type LinksWindowRequest = { ask: "tab.history"; step: 1 | -1 };

/** Where Back or Forward landed, and whether it can go on. */
export interface HistoryStep {
  file: FileAddress;
  group: string;
  back: boolean;
  forward: boolean;
}

/**
 * From a window, for paths outside its own folders. Each `paths` is the list
 * of places one link can mean, best first (see linkRules.ts). Main looks at
 * the disk itself and never trusts what the window thinks is there.
 */
export type LinkCall =
  | { cmd: "check"; asks: string[][] }
  /** Opens a file Filemark can show, in whichever project has it. `addFolder`:
   *  the user agreed to add its folder to this project first. */
  | { cmd: "open"; paths: string[]; target: OpenTarget; addFolder: boolean; background: boolean }
  /** Shows it in Finder. Nothing is ever opened or run. */
  | { cmd: "reveal"; paths: string[] }
  /** After a rename or move: the links in this project's documents that
   *  pointed at the old places, and what they would become. Nothing is written. */
  | { cmd: "moved"; moves: PathMove[] }
  /** The user agreed: those links are changed on disk, worked out again first. */
  | { cmd: "update"; moves: PathMove[] };

export type LinkCallAnswer = { check: PathAnswer[]; open: PathAnswer; reveal: PathAnswer; moved: LinksUpdate; update: LinksUpdate };

/** A file or folder that is now at `to`; absolute paths. */
export interface PathMove {
  from: string;
  to: string;
}

/** One link to change, as written in the document. */
export interface LinkFix {
  line: number;
  from: string;
  to: string;
}

export interface LinkFileUpdate {
  path: string;
  project: string;
  fixes: LinkFix[];
  /** Why it was left as it is, e.g. unsaved text in a window; null when changed or to change. */
  skipped: string | null;
}

export interface LinksUpdate {
  files: LinkFileUpdate[];
  /** Links changed, or to change in a dry run; skipped files not counted. */
  count: number;
  written: boolean;
}

/** Where one link of a document goes, as `file links` prints it. */
export interface LinkRow {
  line: number;
  /** As written in the document; `[[Name]]` for wikilinks. */
  href: string;
  label: string;
  /**
   * file: shown in this project. project: in another project. outside: a file
   * Filemark can show, in no project. folder: a folder without a README.
   * other: there, but not something Filemark shows. choose: several files fit.
   * web, here: a web page, a place in the same document. broken: nothing there.
   * missing-heading: the file is there, but not the `#heading` in `target`.
   */
  kind: "file" | "project" | "outside" | "folder" | "other" | "choose" | "web" | "here" | "broken" | "missing-heading";
  /** Where it goes, or the path it looked for when broken. */
  path: string | null;
  /** The other project's name, for kind "project". */
  project: string | null;
  target: OpenTarget;
  /** For kind "choose". */
  choices: string[];
}

/** A link from another file, for `file links --from`. */
export interface Backlink {
  path: string;
  line: number;
  href: string;
}

export interface BrokenLink {
  path: string;
  line: number;
  href: string;
  /** missing-file: nothing is where it points. missing-heading: the file is
   *  there, without that heading. */
  kind: "missing-file" | "missing-heading";
  /** The path it looked for, or the file without the heading. */
  looked: string;
  /** The heading not found, for missing-heading. */
  heading: string | null;
}

export interface LinksCheck {
  project: string;
  documents: number;
  links: number;
  /** How many links are broken: the length of `broken`. */
  brokenCount: number;
  broken: BrokenLink[];
}

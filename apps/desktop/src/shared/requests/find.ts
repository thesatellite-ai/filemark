import type { FileAddress } from "../contract";
import type { MatchOptions, Span } from "../textMatch";

/** Find in page and search in files, from the command line. */
export type FindRequest =
  /** `folder`: a folder's path, or its name in the sidebar. `types`: file
   *  endings to keep; `exclude`: directories to leave out. */
  | {
      cmd: "search";
      project: string;
      query: string;
      limit: number;
      folder?: string;
      options?: MatchOptions;
      types?: string[];
      exclude?: string[];
      /** Also show the results in the window's search panel. */
      show?: boolean;
      /** Every project, open or closed, instead of `project` alone. */
      all?: boolean;
      background?: boolean;
    }
  /** The matches in one file. `show`: open it with the find bar. */
  | { cmd: "find"; path: string; query: string; options: MatchOptions; show: boolean; background: boolean };

export type FindWindowRequest =
  /** Opens the find bar on the shown file with this text, and answers how many
   *  matches the page has. */
  | { ask: "find.show"; file: FileAddress; query: string; options: MatchOptions }
  /** Opens the search panel and runs this search in it. */
  | { ask: "search.show"; search: SearchQuery }
  /** Marks a result of another window's search panel in the file just opened
   *  here. `at`: which match of the file it is, when the counts can agree. */
  | { ask: "search.mark"; file: FileAddress; query: string; options: MatchOptions; at?: { ordinal: number; total: number } };

/** What the search panel searches: this project, every project, or one
 *  folder of this project (`SearchQuery.folder`). */
export type SearchScope = "project" | "all" | "folder";

/** One folder of a project, at any depth: a project folder (`dir` empty) or a
 *  directory inside it ("plans/2026"). By id, so two folders of the same name
 *  stay apart. */
export interface SearchFolder {
  folderId: string;
  dir: string;
  /** How the panel names it, "docs/plans": kept to name it when it is gone. */
  name: string;
}

/** What the search panel asks for. */
export interface SearchQuery {
  query: string;
  options: MatchOptions;
  /** "docs, *.md": directories, file names and file endings to keep. Empty = all. */
  include: string;
  /** "archive, drafts": directories and files to leave out. */
  exclude: string;
  /** Left out: this project. */
  scope?: SearchScope;
  /** With scope "folder": the folder. Include and exclude apply inside it. */
  folder?: SearchFolder;
}

/** From the window's search panel. Results come back as `search-results` events. */
export type SearchCall =
  /** `only`: search these files again after they changed on disk. */
  | { cmd: "start"; id: number; search: SearchQuery; only?: FileAddress[] }
  | { cmd: "stop"; id: number }
  /** Opens a result from another project in that project's own window, at the
   *  line, and marks the match there. */
  | { cmd: "open"; project: string; file: FileAddress; line: number; query: string; options: MatchOptions; at?: { ordinal: number; total: number } };

export interface LineResult {
  /** 1 is the first line. */
  line: number;
  /** Where the first match starts in the whole line; 1 is the first character. */
  column: number;
  /** The line, cut to a readable length around its first match. */
  text: string;
  /** The matches inside `text`. */
  spans: Span[];
  /** How many matches the whole line has. */
  count: number;
}

export interface FileResult {
  file: FileAddress;
  /** Inside the project, "notes/plan.md"; the folder's name first when the
   *  project has several folders. */
  path: string;
  lines: LineResult[];
  /** Only when searching every project. `here`: the window's own. */
  project?: { id: string; name: string; here: boolean };
}

/** One part of a running search's results. */
export interface SearchBatch {
  id: number;
  files: FileResult[];
  /** Files whose old results this batch replaces (a search again of `only`). */
  replaced: FileAddress[];
  searched: number;
  total: number;
  done: boolean;
  /** The match limit was reached. */
  truncated: boolean;
  /** Not searched: too large or unreadable. */
  skipped: number;
  /** Searching every project: folders that are gone, so not searched. */
  missing?: { project: string; path: string }[];
  /** Searching every project: the projects (ids) that have more results than
   *  their share of the limit; each project has its own share. */
  full?: string[];
  /** Files changed on disk in another open project while All projects is
   *  shown: their old results go, `files` brings the new ones. Progress and
   *  the count of searched files stay as they are. */
  live?: { project: string; dropped: FileAddress[] };
  /** Scope "folder": the folder was removed from the project, or renamed or
   *  deleted on disk. Nothing was searched. */
  folderGone?: boolean;
  error?: string;
}

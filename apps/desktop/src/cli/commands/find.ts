import { flag, folderKey, option, options, toPath, toProject, UsageError, wholeNumber } from "../args";
import type { LineResult } from "../../shared/requests/find";
import type { MatchOptions } from "../../shared/textMatch";
import { plural } from "../render";
import type { CommandSpec, OptionSpec, Typed } from "../spec";
import { BACKGROUND, FILE_ARG, NO_PROJECT, PROJECT_OPTION } from "./core";
import { MAX_READ_TEXT } from "../../shared/readLimit";

const DEFAULT_LIMIT = 50;

/** The three switches of the find bar and the search panel. */
const MATCH_OPTIONS: Record<string, OptionSpec> = {
  case: { summary: "Match capitals exactly." },
  word: { summary: "Whole words only: no letter, digit or _ right before or after." },
  regex: { summary: "TEXT is a regular expression (JavaScript's)." },
};
const MATCH_DETAILS = [
  "Matches never cross a line break. The find bar, the search panel and these commands use the same rule, so their counts agree.",
  "A regular expression that takes too long (more than a few seconds on one file) stops with an error instead of hanging.",
];

function matchOptions(typed: Typed): MatchOptions {
  return { matchCase: flag(typed, "case"), wholeWord: flag(typed, "word"), regex: flag(typed, "regex") };
}

const usesOptions = (o: MatchOptions): boolean => o.matchCase || o.wholeWord || o.regex;

export const findCommands: CommandSpec[] = [
  {
    name: "search",
    runs: "reads",
    startsWith: ["show"],
    summary: "Find text in a project's files and file names, or in every project's",
    args: [{ name: "TEXT", summary: "What to look for; capitals don't matter unless --case." }],
    options: {
      project: PROJECT_OPTION,
      all: { summary: "Every project, open or closed, instead of one. A missing folder is named and skipped." },
      folder: { value: "FOLDER", summary: "Only this folder of the project, or a directory inside it at any depth: its path, or the folder's name in the sidebar." },
      type: { value: "ENDING", summary: "Only files with this ending (md, csv). Can be given more than once.", many: true },
      exclude: { value: "DIR", summary: 'Leave out directories with this name or path ("archive", "notes/old"). Can be given more than once.', many: true },
      ...MATCH_OPTIONS,
      limit: { value: "N", summary: `Stop after N results (default ${DEFAULT_LIMIT}).` },
      show: { summary: "Also show the results in the window's search panel (⇧⌘F). With --folder, the panel is limited to that folder, as \"Search in this folder\" does." },
      background: BACKGROUND,
    },
    details: [
      ...MATCH_DETAILS,
      "With --all, --limit is shared fairly: each project with hits gets a part, then each of its files, so no project with hits looks empty. The end says how many hits each project has and the option that shows them all. The search only reads: no project is opened or changed. --project, --folder and --show are for one project.",
      "A hit is a line (or a file name): a line with the text three times counts once. The end says how many hits there are when some are left out, for one project as for --all.",
      `A file over ${MAX_READ_TEXT} is not read; the end names it under "Not searched" (skipped in --json).`,
    ],
    output:
      "path:line: text per hit; with --all, [project] first, then how many hits each project has when some are left out. --json: {hits: [{path, line (null for a file name), column, text}], truncated, skipped, total (every hit, counted up to 100,000), totalExact (false when there were more to count), more (the option that shows the rest, or null)}; with --all, each hit also has project and projectId, and the answer has projects (how many searched), missing: [{project, path}] and byProject: [{project, projectId, hits, shown, files}].",
    errors: [
      NO_PROJECT,
      "The project has no such folder: it lists its folders. A path inside a folder that does not exist: Folder not found.",
      "TEXT is not a valid regular expression, or takes too long.",
      "--all with --project, --folder or --show.",
    ],
    examples: [
      'filemark search "build order"',
      "filemark search TODO --project site --limit 10 --json",
      "filemark search garden --folder notes",
      "filemark search draft --folder ./notes/plans --show",
      'filemark search "\\bv[0-9]+\\.[0-9]+" --regex --type md --exclude archive',
      "filemark search Plan --case --word --show",
      'filemark search "invoice" --all --type md --json',
    ],
    request(typed) {
      const limit = option(typed, "limit");
      const folder = option(typed, "folder");
      const match = matchOptions(typed);
      const types = options(typed, "type");
      const exclude = options(typed, "exclude");
      const all = flag(typed, "all");
      if (all) for (const name of ["project", "folder", "show"]) if (typed.options[name] !== undefined) throw new UsageError(`--all searches every project: leave out --${name}.`);
      return {
        cmd: "search",
        project: toProject(option(typed, "project")),
        query: typed.args[0]!,
        limit: limit === undefined ? DEFAULT_LIMIT : wholeNumber(limit, "--limit"),
        ...(folder !== undefined && { folder: folderKey(folder) }),
        ...(usesOptions(match) && { options: match }),
        ...(types.length > 0 && { types }),
        ...(exclude.length > 0 && { exclude }),
        ...(flag(typed, "show") && { show: true, background: flag(typed, "background") }),
        ...(all && { all: true }),
      };
    },
    render(r: {
      hits: { project?: string; path: string; line: number | null; text: string }[];
      truncated: boolean;
      skipped: string[];
      projects?: number;
      missing?: { project: string; path: string }[];
      total?: number;
      totalExact?: boolean;
      byProject?: { project: string; hits: number; shown: number }[];
      more?: string | null;
    }) {
      const lines = r.hits.map((h) => `${h.project === undefined ? "" : `[${h.project}] `}${h.line === null ? `${h.path}: (file name)` : `${h.path}:${h.line}: ${h.text}`}`);
      if (!r.hits.length) lines.push(r.projects === undefined ? "Nothing found." : `Nothing found in ${plural(r.projects, "project")}.`);
      if (r.truncated && r.byProject) {
        const each = r.byProject.map((p) => `${p.project} ${p.shown} of ${p.hits.toLocaleString("en-US")}`).join(", ");
        const total = `${r.totalExact ? "" : "at least "}${(r.total ?? 0).toLocaleString("en-US")}`;
        lines.push(`Shown ${r.hits.length} of ${total} hits: ${each}.`);
        lines.push(r.totalExact ? `To see them all, add ${r.more}.` : `Too many to count: narrow it with ${r.more}.`);
      } else if (r.truncated && r.total !== undefined) {
        const total = `${r.totalExact ? "" : "at least "}${r.total.toLocaleString("en-US")}`;
        lines.push(`Shown ${r.hits.length} of ${total} hits.`);
        lines.push(r.totalExact ? `To see them all, add ${r.more}.` : `Too many to count: narrow it with ${r.more}.`);
      } else if (r.truncated) lines.push("There are more results. Raise --limit to see them.");
      if (r.skipped.length) lines.push(`Not searched (too large or unreadable): ${r.skipped.join(", ")}`);
      for (const m of r.missing ?? []) lines.push(`Not searched, the folder is missing: [${m.project}] ${m.path}`);
      return lines.join("\n");
    },
  },
  {
    name: "find",
    runs: "reads",
    startsWith: ["show"],
    summary: "Find text in one file, like the find bar (⌘F)",
    args: [FILE_ARG, { name: "TEXT", summary: "What to look for; capitals don't matter unless --case." }],
    options: {
      ...MATCH_OPTIONS,
      show: { summary: "Also open the file in its window with the find bar on the first match." },
      background: BACKGROUND,
    },
    details: [
      ...MATCH_DETAILS,
      "Lists the matching lines of the file as it is on disk. With --show, the window counts the matches in what it shows: the rendered view can differ from the text (no markdown signs, no hidden parts).",
      `A file over ${MAX_READ_TEXT} is not read: that is an error, not_supported. The find bar in its window still finds text in it.`,
    ],
    output: "line: text per matching line, then the count. --json: {path, count, truncated, lines: [{line, column, text, spans, count}], shown: {count, current, view, error} or null}.",
    errors: ["FILE is in no project, is missing, or Filemark can't show it.", `FILE is larger than ${MAX_READ_TEXT} (not_supported).`, "TEXT is not a valid regular expression, or takes too long."],
    examples: ['filemark find docs/PLAN.md "open question"', "filemark find notes/today.md todo --word --show", 'filemark find data.json "v[0-9]+\\.[0-9]+" --regex --json'],
    request: (typed) => ({
      cmd: "find",
      path: toPath(typed.args[0]!),
      query: typed.args[1]!,
      options: matchOptions(typed),
      show: flag(typed, "show"),
      background: flag(typed, "background"),
    }),
    render(r: { count: number; truncated: boolean; lines: LineResult[]; shown: { count: number; current: number; view: string; error: string | null } | null }) {
      const out = r.lines.map((l) => `${String(l.line).padStart(5)}: ${l.text.trim()}`);
      out.push(r.count ? `${r.count} ${r.count === 1 ? "match" : "matches"} in ${plural(r.lines.length, "line")}.` : "Nothing found.");
      if (r.truncated) out.push("Only the first lines are listed.");
      if (r.shown) out.push(r.shown.error ? `In the window: ${r.shown.error}` : `In the window (${r.shown.view} view): ${r.shown.count ? `${r.shown.current} of ${r.shown.count}` : "no match"}.`);
      return out.join("\n");
    },
  },
];

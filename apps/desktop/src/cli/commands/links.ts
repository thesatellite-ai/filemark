import { flag, option, toPath, toProject, UsageError } from "../args";
import type { Backlink, LinkRow, LinksCheck, LinksUpdate } from "../../shared/requests/links";
import { columns, plural, short } from "../render";
import type { CommandSpec } from "../spec";
import { FILE_ARG, NO_PROJECT, NOT_OPEN, PROJECT_ARG, PROJECT_OPTION } from "./core";

const NO_FILE = "The file is in no project, or is not there.";

/** Where a link goes, in a few words. */
function goesTo(row: LinkRow): string {
  const at = row.target.line !== undefined ? `:${row.target.line}` : row.target.heading ? `#${row.target.heading}` : "";
  const path = row.path === null ? "" : row.kind === "web" ? row.path : short(row.path);
  switch (row.kind) {
    case "file":
      return path + at;
    case "project":
      return `${path}${at}  (project ${row.project})`;
    case "outside":
      return `${path}  (in no project)`;
    case "folder":
      return `${path}/  (folder)`;
    case "other":
      return path ? `${path}  (shown in Finder)` : "(not followed)";
    case "choose":
      return `one of: ${row.choices.map(short).join(", ")}`;
    case "web":
      return path;
    case "here":
      return `this file${at}`;
    case "broken":
      return `BROKEN, looked for ${path}`;
    case "missing-heading":
      return `MISSING HEADING ${at} in ${path || "this file"}`;
  }
}

/** The changed links, file by file; also for file rename and file move. */
export function linksUpdateText(r: LinksUpdate): string {
  const rows = r.files.flatMap((f) => (f.skipped ? [[short(f.path), `left alone: ${f.skipped}`, ""]] : f.fixes.map((x) => [`${short(f.path)}:${x.line}`, x.from, `-> ${x.to}`])));
  const files = r.files.filter((f) => !f.skipped).length;
  const total = r.count ? `${r.written ? "Changed" : "Would change"} ${plural(r.count, "link")} in ${plural(files, "file")}.` : "No links to change.";
  return rows.length ? `${columns(rows)}\n${total}` : total;
}

export const linksCommands: CommandSpec[] = [
  {
    name: "file links",
    runs: "reads",
    summary: "List a file's links and where each goes, or the files that link to it",
    args: [FILE_ARG],
    options: { from: { summary: "List the files that link to this one instead." } },
    details: [
      "Reads normal links, [[wikilinks]], link definitions and <a href> from the file's text, never from code.",
      "Links follow the same rules as a click in the app: ./guide finds guide.md, a folder finds its README, /docs starts at the top of the folder, then of the disk.",
      "--from reads every document of the project, so it also counts files that are not open.",
    ],
    output:
      "line, link and where it goes; broken links say BROKEN, a link to a heading the file does not have says MISSING HEADING. --json: {path, project, links: [{line, href, label, kind (file, project, outside, folder, other, choose, web, here, broken, missing-heading), path, project, target: {line, heading}, choices}]}. With --from: {path, project, from: [{path, line, href}]}.",
    errors: [NO_FILE],
    examples: ["filemark file links docs/guide.md", "filemark file links docs/guide.md --json", "filemark file links docs/setup.md --from"],
    request: (typed) => ({ cmd: "file.links", path: toPath(typed.args[0]!), from: flag(typed, "from") }),
    render(data: { path: string; links: LinkRow[] } | { path: string; from: Backlink[] }) {
      if ("from" in data) {
        if (!data.from.length) return `No file links to ${short(data.path)}.`;
        return data.from.map((b) => `${short(b.path)}:${b.line}  ${b.href}`).join("\n");
      }
      if (!data.links.length) return `${short(data.path)} has no links.`;
      return columns(data.links.map((row) => [`${row.line}`, row.href, goesTo(row)]));
    },
  },
  {
    name: "links check",
    runs: "reads",
    summary: "List the broken links of every document in a project",
    args: [PROJECT_ARG],
    details: [
      "A link is broken when nothing is where it points, the way a click would find it (missing file), or when the file is there but not the #heading it names (missing heading). Headings are matched the way the app makes their ids. Links to web pages are not checked.",
      "Exits with 1 when it finds broken links (--json still says ok:true: the check itself worked), 0 when there are none. Read brokenCount in --json to act on them.",
    ],
    output: "path:line, link and what is missing; then a count. --json: {project, documents, links, brokenCount, broken: [{path, line, href, kind (missing-file or missing-heading), looked, heading}]}.",
    errors: [NO_PROJECT],
    examples: ["filemark links check", "filemark links check site --json"],
    request: (typed) => ({ cmd: "links.check", project: toProject(typed.args[0]) }),
    exitCode: (r: LinksCheck) => (r.brokenCount ? 1 : 0),
    render(r: LinksCheck) {
      const rows = r.broken.map((b) => [`${short(b.path)}:${b.line}`, b.href, b.kind === "missing-heading" ? `no heading #${b.heading} in ${short(b.looked)}` : `looked for ${short(b.looked)}`]);
      const total = `${rows.length ? plural(rows.length, "broken link") : "No broken links"} in ${plural(r.documents, "document")} (${plural(r.links, "link")} checked).`;
      return rows.length ? `${columns(rows)}\n${total}` : total;
    },
  },
  {
    name: "links update",
    runs: "starts",
    summary: "After a file or folder was moved outside Filemark, change the links that still point at its old place",
    args: [
      { name: "FROM", summary: "Where it was." },
      { name: "TO", summary: "Where it is now." },
    ],
    options: { "dry-run": { summary: "Only list the links that would change." } },
    details: [
      "For moves made in a shell or Finder. A rename or move in Filemark itself (sidebar, file rename, file move) asks about the links on its own.",
      "Reads every document of each project that has the place: links that found a file before the move and miss it now are rewritten in the style they had (relative, /from-the-top, ./guide without .md, [[Name]]). Links that were broken before, and web links, are left alone.",
      "A document with unsaved text in a window is left alone and listed. Run with --dry-run first to see the list.",
    ],
    output: "path:line, old link -> new link; then a count. --json: {files: [{path, project, fixes: [{line, from, to}], skipped}], count, written}.",
    errors: ["Nothing is at TO.", "FROM is still there: move it first.", "TO is in no project."],
    examples: ["filemark links update docs/plan.md docs/archive/plan.md --dry-run", "filemark links update notes/old notes/new --json"],
    request: (typed) => {
      if (typed.args.length !== 2) throw new UsageError("Name where it was, then where it is now.");
      return { cmd: "links.update", from: toPath(typed.args[0]!), to: toPath(typed.args[1]!), dryRun: flag(typed, "dry-run") };
    },
    render: linksUpdateText,
  },
  ...([-1, 1] as const).map(
    (step): CommandSpec => ({
      name: step < 0 ? "tab back" : "tab forward",
      runs: "window",
      summary: step < 0 ? "Go back to the file and place you were before" : "Go forward again after tab back",
      options: { project: PROJECT_OPTION },
      details: [
        "Steps through the files you showed and the places in them you jumped to, by links, search, tabs or the command line, in the shown tab group only. Each group has its own history, kept while the window is open. A closed tab opens again; a deleted file is skipped.",
      ],
      output: "The file shown now. --json: {project, path, group, back, forward}; back and forward say whether another step is possible.",
      errors: [NO_PROJECT, NOT_OPEN, `Nothing to go ${step < 0 ? "back" : "forward"} to in this tab group (exit 1).`],
      examples: step < 0 ? ["filemark tab back", "filemark tab back --project site --json"] : ["filemark tab forward", "filemark tab forward --project site --json"],
      request: (typed) => ({ cmd: "tab.history", project: toProject(option(typed, "project")), step }),
      render: (r: { path: string | null; group: string }) => `Showing ${r.path ? short(r.path) : "a file"} (group ${r.group})`,
    }),
  ),
];

import type { ChangesAnswer } from "../../main/commands/edit";
import type { OpenWithApp } from "../../shared/requests/edit";
import { flag, option, toPath, toProject, UsageError } from "../args";
import { columns, plural, short } from "../render";
import type { ArgSpec, CommandSpec, OptionSpec, Typed } from "../spec";
import { FILE_ARG, NO_PROJECT, NOT_OPEN, PROJECT_ARG, PROJECT_OPTION } from "./core";
import { linksUpdateText } from "./links";

const ENTRY_ARG: ArgSpec = { name: "PATH", summary: "A file or folder inside a project folder, by its real path: a command that changes files takes no folder name of the sidebar (filemark files prints the paths)." };
const ENTRIES_ARG: ArgSpec = { name: "PATH", summary: "Files or folders inside project folders, by their real paths (filemark files prints them).", many: true };
const OUTSIDE = "The path is in no project: Filemark changes files only inside project folders.";
const TAKEN = "Something is already at the new name: nothing is replaced.";
const PROJECT_FOLDER = "A project folder itself can't be renamed, moved or deleted.";
const CHANGES = "What changed, one line each. --json: {changes: [{op, from, to, kind}], undo}; op is created, moved, copied or trashed; undo and redo name what file undo and file redo would do now.";

const VERB: Record<ChangesAnswer["changes"][number]["op"], string> = { created: "Made", moved: "Moved", copied: "Copied", trashed: "In the Trash" };

function changesText(r: ChangesAnswer): string {
  return r.changes.map((ch) => (ch.from && ch.to ? `${VERB[ch.op]}: ${short(ch.from)} -> ${short(ch.to)}` : `${VERB[ch.op]}: ${short(ch.to ?? ch.from ?? "")}`)).join("\n") || "Nothing changed.";
}

/** The move, then the links that pointed at the old place: changed, or listed with the way to change them. */
function movedText(r: ChangesAnswer): string {
  const moved = changesText(r);
  const links = r.links;
  if (!links?.files.length) return moved;
  if (links.written) return `${moved}\n${linksUpdateText(links)}`;
  const rows = links.files.flatMap((f) => f.fixes.map((x) => [`${short(f.path)}:${x.line}`, x.from]));
  const first = r.changes.find((ch) => ch.op === "moved");
  const how = first?.from && first.to ? `filemark links update ${short(first.from)} ${short(first.to)}` : "filemark links update FROM TO";
  return `${moved}\n${plural(links.count, "link")} now ${links.count === 1 ? "leads" : "lead"} nowhere:\n${columns(rows)}\nTo change them: ${how} (or add --update-links next time).`;
}

/** An undo or redo, then the links it put back and those that stay. */
function undoneText(r: ChangesAnswer): string {
  const done = changesText(r);
  const links = r.links;
  if (!links?.files.length) return done;
  const back = links.files.filter((f) => !f.skipped).flatMap((f) => f.fixes.map((x) => [`${short(f.path)}:${x.line}`, x.from, `-> ${x.to}`]));
  const stay = links.files.filter((f) => f.skipped).flatMap((f) => f.fixes.map((x) => [`${short(f.path)}:${x.line}`, x.from, `(${f.skipped})`]));
  const parts = [done];
  if (back.length) parts.push(`Links changed back:\n${columns(back)}`);
  if (stay.length) parts.push(`${plural(stay.length, "link")} ${stay.length === 1 ? "stays" : "stay"} as ${stay.length === 1 ? "it is" : "they are"}; check ${stay.length === 1 ? "it" : "them"} with filemark links check:\n${columns(stay)}`);
  return parts.join("\n");
}

const UPDATE_LINKS: OptionSpec = { summary: "Also change the links in other files that pointed at the old place, in the style they were written." };
const LINKS_DETAIL =
  "Links in other documents that led to the old place are not changed by themselves: they are listed, and links update FROM TO changes them. With --update-links they are changed at once. A document with unsaved text in a window is left alone and listed. file undo puts changed links back, in each document not changed since.";
const MOVED = `${CHANGES} After a rename or move also links: {files: [{path, project, fixes: [{line, from, to}], skipped}], count, written}.`;

const paths = (typed: Typed): string[] => typed.args.map(toPath);

/** All but the last word are the entries, the last is the folder. */
function entriesAndFolder(typed: Typed): { paths: string[]; to: string } {
  if (typed.args.length < 2) throw new UsageError("Name what to move or copy, then the folder it goes into.");
  const all = paths(typed);
  return { paths: all.slice(0, -1), to: all[all.length - 1]! };
}

const EDITOR_ONLY = "The window shows it in its editor; the project must be open.";
const WINDOW: OptionSpec = PROJECT_OPTION;

/** `file new`, `file rename`, `file write` and the rest: changes on disk. */
export const editCommands: CommandSpec[] = [
  {
    name: "file new",
    runs: "starts",
    summary: "Make a new file; folders on the way are made too",
    args: [ENTRY_ARG],
    options: { text: { value: "TEXT", summary: "Its first text. Default: empty." } },
    details: ["Never replaces a file that is already there."],
    output: CHANGES,
    errors: [OUTSIDE, TAKEN],
    examples: ["filemark file new docs/ideas.md", "filemark file new notes/2026/today.md --text \"# Today\" --json"],
    request: (typed) => ({ cmd: "file.new", path: toPath(typed.args[0]!), ...(option(typed, "text") !== undefined && { text: option(typed, "text") }) }),
    render: changesText,
  },
  {
    name: "file mkdir",
    runs: "starts",
    summary: "Make a new folder; it stays in the sidebar while empty",
    args: [ENTRY_ARG],
    output: CHANGES,
    errors: [OUTSIDE, TAKEN],
    examples: ["filemark file mkdir docs/drafts", "filemark file mkdir notes/2026/june --json"],
    request: (typed) => ({ cmd: "file.mkdir", path: toPath(typed.args[0]!) }),
    render: changesText,
  },
  {
    name: "file rename",
    runs: "starts",
    summary: "Give a file or folder a new name; open tabs, stars and notes follow it, links only with --update-links",
    args: [ENTRY_ARG, { name: "NAME", summary: "The new name only, without a folder. A change of capitals only works too." }],
    options: { "update-links": UPDATE_LINKS },
    details: [LINKS_DETAIL],
    output: MOVED,
    errors: [OUTSIDE, TAKEN, PROJECT_FOLDER],
    examples: ["filemark file rename docs/plan.md PLAN.md", "filemark file rename docs/drafts old-drafts --update-links --json"],
    request: (typed) => {
      if (typed.args.length !== 2) throw new UsageError("Name the file, then its new name.");
      return { cmd: "file.rename", path: toPath(typed.args[0]!), name: typed.args[1]!, updateLinks: flag(typed, "update-links") };
    },
    render: movedText,
  },
  {
    name: "file move",
    runs: "starts",
    summary: "Move files or folders into a folder; open tabs, stars and notes follow, links only with --update-links",
    args: [{ ...ENTRIES_ARG, summary: "Files or folders, then the folder they go into (last)." }],
    options: { "update-links": UPDATE_LINKS },
    details: [LINKS_DETAIL],
    output: MOVED,
    errors: [OUTSIDE, TAKEN, PROJECT_FOLDER, "A folder can't go into itself."],
    examples: ["filemark file move docs/old.md archive --update-links", "filemark file move a.md b.md docs/done --json"],
    request: (typed) => ({ cmd: "file.move", ...entriesAndFolder(typed), updateLinks: flag(typed, "update-links") }),
    render: movedText,
  },
  {
    name: "file copy",
    runs: "starts",
    summary: "Copy files or folders into a folder",
    args: [{ ...ENTRIES_ARG, summary: "Files or folders, then the folder the copies go into (last)." }],
    details: ["A taken name is refused; file duplicate makes \"name copy\" instead."],
    output: CHANGES,
    errors: [OUTSIDE, TAKEN, "A folder can't go into itself."],
    examples: ["filemark file copy docs/PLAN.md archive", "filemark file copy templates/a.md templates/b.md docs --json"],
    request: (typed) => ({ cmd: "file.copy", ...entriesAndFolder(typed) }),
    render: changesText,
  },
  {
    name: "file duplicate",
    runs: "starts",
    summary: "Make a copy next to each file or folder, named \"name copy\"",
    args: [ENTRIES_ARG],
    output: CHANGES,
    errors: [OUTSIDE, PROJECT_FOLDER],
    examples: ["filemark file duplicate docs/PLAN.md", "filemark file duplicate docs/templates --json"],
    request: (typed) => ({ cmd: "file.duplicate", paths: paths(typed) }),
    render: changesText,
  },
  {
    name: "file delete",
    runs: "starts",
    summary: "Put files or folders in the Trash",
    args: [ENTRIES_ARG],
    options: { recursive: { summary: "Needed for a folder with something in it." } },
    details: ["filemark file undo brings it back from the Trash, or put it back from the Trash in Finder."],
    output: CHANGES,
    errors: [OUTSIDE, PROJECT_FOLDER, "A folder with files in it needs --recursive."],
    examples: ["filemark file delete docs/old.md", "filemark file delete docs/drafts --recursive --json"],
    request: (typed) => ({ cmd: "file.delete", paths: paths(typed), recursive: flag(typed, "recursive") }),
    render: changesText,
  },
  {
    name: "file undo",
    runs: "starts",
    summary: "Take back the last new, rename, move, copy, duplicate or delete in a project",
    args: [PROJECT_ARG],
    details: [
      "A delete comes back from the Trash when it is there unchanged and its name is free; else the answer says where it is.",
      "The links a rename or move changed (--update-links) go back too, in each file not changed since; the answer lists the links that stay.",
      "A step that can't be undone any more (its file was changed, taken or deleted since) is dropped with an error, so the next undo takes back the change before it.",
    ],
    output: `${CHANGES} --json also has project, and after a rename or move with changed links also links (as file rename prints them; skipped says why a file kept its links).`,
    errors: [NO_PROJECT, "Nothing to undo.", "The file was changed or taken since: nothing is undone."],
    examples: ["filemark file undo", "filemark file undo site --json"],
    request: (typed) => ({ cmd: "file.undo", project: toProject(typed.args[0]) }),
    render: undoneText,
  },
  {
    name: "file redo",
    runs: "starts",
    summary: "Do again what the last file undo took back in a project",
    args: [PROJECT_ARG],
    details: ["Any new change after the undo ends the chance to redo it.", "Links an undo put back are changed again, in each file not changed since."],
    output: `${CHANGES} --json also has project, and links as for file undo.`,
    errors: [NO_PROJECT, "Nothing to redo.", "The name is taken again: nothing is redone."],
    examples: ["filemark file redo", "filemark file redo site --json"],
    request: (typed) => ({ cmd: "file.redo", project: toProject(typed.args[0]) }),
    render: undoneText,
  },
  {
    name: "file write",
    runs: "starts",
    summary: "Replace a file's text with what comes on standard input",
    args: [FILE_ARG],
    options: {
      create: { summary: "Make the file when it is not there." },
      force: { summary: "Write even while the window has unsaved text for it; the window keeps its text." },
    },
    details: ["The text comes on standard input: cat draft.md | filemark file write docs/PLAN.md", "Line endings, a BOM, permissions and links stay as they were."],
    output: "The file and its size. --json: {path, bytes, hash}.",
    errors: [OUTSIDE, "No such file: add --create.", "The window has unsaved text for the file: add --force."],
    examples: ["filemark file write notes/today.md --create", "filemark file write docs/PLAN.md --force --json"],
    request: (typed) => ({ cmd: "file.write", path: toPath(typed.args[0]!), text: "", create: flag(typed, "create"), force: flag(typed, "force") }),
    input: (request, text) => ({ ...request, text }),
    render: (r: { path: string; bytes: number }) => `Wrote ${plural(r.bytes, "byte")}: ${short(r.path)}`,
  },
  {
    name: "file unsaved",
    runs: "reads",
    summary: "List files with text typed in Filemark and not saved yet",
    args: [PROJECT_ARG],
    details: ["That text is kept through quitting and crashes until it is saved or thrown away."],
    output: "One file per line, with when it was typed. --json: {project, files: [{path, savedAt, chars}]}.",
    errors: [NO_PROJECT],
    examples: ["filemark file unsaved", "filemark file unsaved site --json"],
    request: (typed) => ({ cmd: "file.unsaved", project: toProject(typed.args[0]) }),
    render: (r: { files: { path: string; savedAt: string }[] }) => columns(r.files.map((f) => [short(f.path), new Date(f.savedAt).toLocaleString()])) || "No unsaved text.",
  },
  {
    name: "file show-all",
    runs: "starts",
    summary: "Show every file in a project's sidebar, not only documents",
    args: [PROJECT_ARG],
    options: { off: { summary: "Back to documents only." } },
    details: ["Kept per project. Folders like node_modules and .git stay hidden."],
    output: "How many files and empty folders the sidebar lists now. --json: {project, on, files, emptyFolders}.",
    errors: [NO_PROJECT],
    examples: ["filemark file show-all", "filemark file show-all site --off --json"],
    request: (typed) => ({ cmd: "file.show-all", project: toProject(typed.args[0]), on: !flag(typed, "off") }),
    render: (r: { project: string; on: boolean; files: number }) => `${r.project} lists ${r.on ? "all files" : "documents"}: ${plural(r.files, "file")}.`,
  },
  {
    name: "file terminal",
    runs: "starts",
    summary: "Open Terminal in a folder, or in a file's folder",
    args: [ENTRY_ARG],
    output: "The folder. --json: {path}.",
    errors: [OUTSIDE],
    examples: ["filemark file terminal docs", "filemark file terminal docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "file.terminal", path: toPath(typed.args[0]!) }),
    render: (r: { path: string }) => `Terminal opened in ${short(r.path)}`,
  },
  {
    name: "file open-with",
    runs: "starts",
    summary: "Open a file in another app, or list the apps that can open it",
    args: [ENTRY_ARG],
    options: { app: { value: "APP", summary: "An app's name (TextEdit) or its path. Default: the file's default app." }, list: { summary: "Only list the apps, the default first." } },
    output: "The app it opened in, or the list. --json: {path, apps: [{name, path, isDefault}] | null, opened}.",
    errors: [OUTSIDE, "No app of that name opens the file: it lists the ones that can."],
    examples: ["filemark file open-with data.csv --list", "filemark file open-with docs/PLAN.md --app TextEdit"],
    request: (typed) => ({ cmd: "file.open-with", path: toPath(typed.args[0]!), list: flag(typed, "list"), ...(option(typed, "app") !== undefined && { app: option(typed, "app") }) }),
    render: (r: { path: string; apps: OpenWithApp[] | null; opened: string | null }) =>
      r.apps ? columns(r.apps.map((a) => [a.name, a.isDefault ? "default" : "", short(a.path)])) || "No app opens it." : `Opened ${short(r.path)} in ${r.opened === "default" ? "its default app" : short(r.opened ?? "")}`,
  },
  {
    name: "file edit",
    runs: "window",
    summary: "Edit a file in its project's window",
    args: [FILE_ARG],
    options: { off: { summary: "Back to reading." }, preview: { summary: "With the rendered page beside the text." } },
    details: [EDITOR_ONLY],
    output: "The file and the mode. --json: {path, project, editing, preview}.",
    errors: [OUTSIDE, NOT_OPEN],
    examples: ["filemark file edit docs/PLAN.md", "filemark file edit docs/PLAN.md --preview --json"],
    request: (typed) => ({ cmd: "file.edit", path: toPath(typed.args[0]!), on: !flag(typed, "off"), preview: flag(typed, "preview") }),
    render: (r: { path: string; editing: boolean }) => `${r.editing ? "Editing" : "Reading"}: ${short(r.path)}`,
  },
  {
    name: "file save",
    runs: "window",
    summary: "Save text typed in a project's window: one file, or all",
    args: [{ ...FILE_ARG, optional: true, summary: "One file. Default: every file with unsaved text in the project." }],
    options: { project: WINDOW },
    details: ["A file changed on disk since is not saved: it is listed as a conflict, and the window offers to compare."],
    output: "Saved files and conflicts. --json: {project, saved: [path], conflicts: [path]}.",
    errors: [NO_PROJECT, NOT_OPEN],
    examples: ["filemark file save", "filemark file save docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "file.save", project: toProject(option(typed, "project")), ...(typed.args[0] !== undefined && { path: toPath(typed.args[0]) }) }),
    render: (r: { saved: string[]; conflicts: string[] }) =>
      [...r.saved.map((p) => `Saved: ${short(p)}`), ...r.conflicts.map((p) => `Changed on disk, not saved: ${short(p)}`)].join("\n") || "Nothing to save.",
  },
  {
    name: "file revert",
    runs: "window",
    summary: "Throw away a file's unsaved text in its window and show the disk's",
    args: [FILE_ARG],
    output: "The file. --json: {path, project}.",
    errors: [OUTSIDE, NOT_OPEN],
    examples: ["filemark file revert docs/PLAN.md", "filemark file revert notes/today.md --json"],
    request: (typed) => ({ cmd: "file.revert", path: toPath(typed.args[0]!) }),
    render: (r: { path: string }) => `Back to the disk's text: ${short(r.path)}`,
  },
  {
    name: "file compare",
    runs: "window",
    summary: "Open a compare tab in the window: unsaved and disk, or two files, side by side",
    args: [FILE_ARG, { name: "OTHER", summary: "A second file of the same project. Default: the window's unsaved text against the disk.", optional: true }],
    options: { diff: { summary: "Print the differences as a unified diff instead of opening a tab; needs no window." } },
    readsWith: ["diff"],
    details: [
      "It opens in a tab of its own, like a file. The same pair again goes to its tab; typing on a file's side is that file's unsaved text.",
      "In filemark ui snapshot, a line of the tab that differs from the other side is marked - on the left and + on the right.",
    ],
    output: "The files. --json: {path, with, project}. With --diff: the differences, empty when there are none; --json: {path, with, project, diff}.",
    errors: [OUTSIDE, NOT_OPEN, "The two files are in different projects."],
    examples: ["filemark file compare docs/PLAN.md", "filemark file compare docs/PLAN.md docs/PLAN-old.md --json", "filemark file compare docs/PLAN.md docs/PLAN-old.md --diff"],
    request: (typed) => ({ cmd: "file.compare", path: toPath(typed.args[0]!), ...(typed.args[1] !== undefined && { with: toPath(typed.args[1]) }), ...(flag(typed, "diff") && { diff: true }) }),
    render: (r: { path: string; with: string | null; diff?: string }) =>
      r.diff !== undefined ? r.diff.trim() || `No differences between ${short(r.path)} and ${r.with ? short(r.with) : "its unsaved text"}.` : `Comparing ${short(r.path)} with ${r.with ? short(r.with) : "its unsaved text"}, in a tab`,
  },
];

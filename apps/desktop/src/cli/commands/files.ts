import { LOG_NAME } from "../../shared/paths";
import { flag, option, toPath, toProject } from "../args";
import { appFiles } from "../connection";
import { columns, plural, short } from "../render";
import type { CommandSpec, OptionSpec } from "../spec";
import { BACKGROUND, FILE_ARG, NO_PROJECT, NOT_OPEN, PROJECT_ARG, PROJECT_OPTION, windowText } from "./core";

const NOT_FOUND = "The file does not exist, or is in no project: it prints the command that adds its folder.";
const PLAIN_ONLY = "A kind of file Filemark can't show.";

interface FileList {
  project: string;
  files: string[];
}

const fileList = (empty: string) => (r: FileList) => r.files.map(short).join("\n") || empty;

/** `file …`: one file of a project, read from disk; star and recent follow the open window. */
export const fileCommands: CommandSpec[] = [
  {
    name: "file show",
    runs: "reads",
    summary: "Show what Filemark knows about a file",
    args: [FILE_ARG],
    output: "Project, folder, size, dates, starred, groups that hold it, number of headings and tasks. --json: {path, name, project, projectId, folder, relPath, size, modified, created, starred, groups: [name], headings, tasks}.",
    errors: [NOT_FOUND],
    examples: ["filemark file show docs/PLAN.md", "filemark file show docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "file.show", path: toPath(typed.args[0]!) }),
    render(f: { path: string; project: string; relPath: string; size: number; modified: string; starred: boolean; groups: string[]; headings: number; tasks: number }) {
      return columns([
        ["File", short(f.path)],
        ["Project", `${f.project}  (${f.relPath})`],
        ["Size", plural(f.size, "byte")],
        ["Changed", new Date(f.modified).toLocaleString()],
        ["Starred", f.starred ? "yes" : "no"],
        ["In groups", f.groups.join(", ") || "none"],
        ["Headings", String(f.headings)],
        ["Tasks", String(f.tasks)],
      ]);
    },
  },
  {
    name: "file text",
    runs: "reads",
    summary: "Print a file's text",
    args: [FILE_ARG],
    output: "The text as it is on disk. --json: {path, text}.",
    errors: [NOT_FOUND, PLAIN_ONLY],
    examples: ["filemark file text docs/PLAN.md", "filemark file text notes/today.md --json"],
    request: (typed) => ({ cmd: "file.text", path: toPath(typed.args[0]!) }),
    render: (r: { text: string }) => r.text.replace(/\n$/, ""),
  },
  {
    name: "file headings",
    runs: "reads",
    summary: "List a file's headings, with their lines",
    args: [FILE_ARG],
    details: ["Use a heading's text with open --heading."],
    output: "Line and heading, indented by level. --json: {path, headings: [{line, level, text}]}.",
    errors: [NOT_FOUND, PLAIN_ONLY],
    examples: ["filemark file headings docs/PLAN.md", "filemark file headings docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "file.headings", path: toPath(typed.args[0]!) }),
    render: (r: { headings: { line: number; level: number; text: string }[] }) =>
      r.headings.map((h) => `${String(h.line).padStart(5)}  ${"  ".repeat(h.level - 1)}${h.text}`).join("\n") || "No headings.",
  },
  ...(["star", "unstar"] as const).map(
    (word): CommandSpec => ({
      name: `file ${word}`,
      runs: "starts",
      summary: word === "star" ? "Star a file, so it shows under Starred in the sidebar" : "Take the star off a file",
      args: [FILE_ARG],
      details: ["Works with the window closed too."],
      output: "What changed. --json: {path, project, starred}.",
      errors: [NOT_FOUND],
      examples: [`filemark file ${word} docs/PLAN.md`, `filemark file ${word} notes/today.md --json`],
      request: (typed) => ({ cmd: "file.star", path: toPath(typed.args[0]!), starred: word === "star" }),
      render: (r: { path: string; starred: boolean }) => `${r.starred ? "Starred" : "Not starred now"}: ${short(r.path)}`,
    }),
  ),
  {
    name: "file starred",
    runs: "reads",
    summary: "List a project's starred files",
    args: [PROJECT_ARG],
    output: "One path per line. --json: {project, files: [path]}.",
    errors: [NO_PROJECT],
    examples: ["filemark file starred", "filemark file starred site --json"],
    request: (typed) => ({ cmd: "file.starred", project: toProject(typed.args[0]) }),
    render: fileList("No starred files."),
  },
  {
    name: "file recent",
    runs: "reads",
    startsWith: ["clear"],
    summary: "List a project's recent files, or clear the list",
    args: [PROJECT_ARG],
    options: { clear: { summary: "Empty the list. It prints what it held." } },
    output: "One path per line, in the sidebar's order. --json: {project, files: [path], cleared}.",
    errors: [NO_PROJECT],
    examples: ["filemark file recent", "filemark file recent site --clear --json"],
    request: (typed) => ({ cmd: "file.recent", project: toProject(typed.args[0]), clear: flag(typed, "clear") }),
    render: (r: FileList & { cleared: boolean }) => (r.cleared ? `Cleared ${plural(r.files.length, "recent file")}.` : fileList("No recent files.")(r)),
  },
  {
    name: "file finder",
    runs: "starts",
    summary: "Show a file in Finder",
    args: [FILE_ARG],
    output: "The path. --json: {path}.",
    errors: [NOT_FOUND],
    examples: ["filemark file finder docs/PLAN.md", "filemark file finder docs --json"],
    request: (typed) => ({ cmd: "file.finder", path: toPath(typed.args[0]!) }),
    render: (r: { path: string }) => `Shown in Finder: ${short(r.path)}`,
  },
  {
    name: "file editor",
    runs: "starts",
    summary: "Open a file in its default app",
    args: [FILE_ARG],
    output: "The path. --json: {path}.",
    errors: [NOT_FOUND, PLAIN_ONLY],
    examples: ["filemark file editor docs/PLAN.md", "filemark file editor data.json --json"],
    request: (typed) => ({ cmd: "file.editor", path: toPath(typed.args[0]!) }),
    render: (r: { path: string }) => `Opened: ${short(r.path)}`,
  },
  {
    name: "file link",
    runs: "starts",
    summary: "Make a link that shows a markdown file in the web playground",
    args: [FILE_ARG],
    details: ["The text is inside the link itself, so anyone with the link can read it."],
    options: { open: { summary: "Open the link in the browser too." } },
    output: "The link. --json: {path, url, opened}.",
    errors: [NOT_FOUND, "Not a markdown file.", "The file is too large to fit in a link."],
    examples: ["filemark file link docs/PLAN.md", "filemark file link docs/PLAN.md --open"],
    request: (typed) => ({ cmd: "file.link", path: toPath(typed.args[0]!), open: flag(typed, "open") }),
    render: (r: { url: string }) => r.url,
  },
];

const TOPICS = "guides, features, shortcuts, cli, markdown, new, about";
const SHOWN: OptionSpec = { summary: "Show it without bringing the window to the front." };

interface WindowRow {
  project: string | null;
  file: string | null;
  focused: boolean;
  visible: boolean;
  fullScreen: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  zoom: number;
}

/** `window …` and `app …`: the app itself. */
export const appCommands: CommandSpec[] = [
  {
    name: "window list",
    runs: "reads",
    summary: "List the open windows",
    output: "Project (or the projects list), the file it shows and its state. --json: [{project, projectId, file, focused, visible, fullScreen, bounds: {x, y, width, height}, zoom}].",
    examples: ["filemark window list", "filemark window list --json"],
    request: () => ({ cmd: "window.list" }),
    render: (rows: WindowRow[]) =>
      columns(rows.map((w) => [w.project ?? "Projects", w.file ? short(w.file) : "", windowText(w)])) || "No windows are open.",
  },
  {
    name: "window reload",
    runs: "window",
    summary: "Load a project's window again; its tabs stay",
    args: [PROJECT_ARG],
    output: "The project. --json: {project}.",
    errors: [NO_PROJECT, NOT_OPEN],
    examples: ["filemark window reload", "filemark window reload site --json"],
    request: (typed) => ({ cmd: "window.reload", project: toProject(typed.args[0]) }),
    render: (r: { project: string }) => `Reloaded ${r.project}.`,
  },
  {
    name: "window devtools",
    runs: "window",
    summary: "Open the developer tools of a project's window",
    args: [PROJECT_ARG],
    output: "The project. --json: {project}.",
    errors: [NO_PROJECT, NOT_OPEN],
    examples: ["filemark window devtools", "filemark window devtools site --json"],
    request: (typed) => ({ cmd: "window.devtools", project: toProject(typed.args[0]) }),
    render: (r: { project: string }) => `Opened the developer tools of ${r.project}.`,
  },
  {
    name: "window projects",
    runs: "starts",
    summary: "Open the projects window",
    options: { background: BACKGROUND },
    output: "That the projects window is open. --json: {opened}.",
    examples: ["filemark window projects", "filemark window projects --background --json"],
    request: (typed) => ({ cmd: "window.projects", background: flag(typed, "background") }),
    render: () => "The projects window is open.",
  },
  {
    name: "window help",
    runs: "starts",
    summary: "Show the help page or a how-to guide in a project's window",
    args: [{ name: "TOPIC", summary: `One of: ${TOPICS}. Or a guide (filemark guide list), also at one heading: github#add-from-a-link.`, optional: true }],
    options: { project: PROJECT_OPTION, background: SHOWN },
    output: "Which project shows the help, and its topic. --json: {project, page, part}.",
    errors: [NO_PROJECT, NOT_OPEN, "No such topic, guide or heading: it lists them."],
    examples: ["filemark window help", "filemark window help cli --background", "filemark window help edit-files"],
    request: (typed) => ({ cmd: "window.help", project: toProject(option(typed, "project")), ...(typed.args[0] !== undefined && { topic: typed.args[0] }), background: flag(typed, "background") }),
    render: (r: { project: string; part: string | null }) => `Help${r.part ? ` (${r.part})` : ""} is open in ${r.project}.`,
  },
  {
    name: "window settings",
    runs: "starts",
    summary: "Show the settings in a project's window",
    args: [{ name: "SECTION", summary: "A section of the settings; a wrong one lists them.", optional: true }],
    options: { project: PROJECT_OPTION, background: SHOWN },
    output: "Which project shows the settings, and the section. --json: {project, page, part}.",
    errors: [NO_PROJECT, NOT_OPEN, "No such section: it lists them."],
    examples: ["filemark window settings", "filemark window settings markdown --background"],
    request: (typed) => ({ cmd: "window.settings", project: toProject(option(typed, "project")), ...(typed.args[0] !== undefined && { section: typed.args[0] }), background: flag(typed, "background") }),
    render: (r: { project: string; part: string | null }) => `Settings${r.part ? ` (${r.part})` : ""} are open in ${r.project}.`,
  },
  {
    name: "app data-folder",
    runs: "reads",
    startsWith: ["show"],
    summary: "Print where Filemark keeps projects, tabs and settings",
    details: [`The app's log is the file ${LOG_NAME} in it.`, "Without --show it never starts the app."],
    options: { show: { summary: "Show it in Finder." } },
    output: "The path. --json: {path, log, shown}.",
    examples: ["filemark app data-folder", "filemark app data-folder --show"],
    // The folder is known here; only showing it in Finder needs the app.
    local: (typed) => (flag(typed, "show") ? undefined : { ...appFiles, shown: false }),
    request: (typed) => ({ cmd: "app.data-folder", show: flag(typed, "show") }),
    render: (r: { path: string }) => short(r.path),
  },
  {
    name: "app start",
    runs: "starts",
    summary: "Start Filemark without showing a window, for the commands that need it running",
    details: ["Reading commands never start Filemark: with it closed they read the stored files. Commands that need a live window (view, note, fold and the like) fail with not_running until it runs.", "Projects that were open when it quit open again."],
    output: "That Filemark is running. --json: {running}.",
    examples: ["filemark app start", "filemark app start --json"],
    request: () => ({ cmd: "app.start" }),
    render: () => "Filemark is running.",
  },
  {
    name: "app quit",
    runs: "reads",
    summary: "Quit Filemark; open projects open again next time",
    details: [
      "Never starts the app.",
      "A window with unsaved text asks Save, Don't Save or Cancel first, and the command waits for the answer. Cancel keeps Filemark open: the command then fails with canceled (exit 1).",
    ],
    output: "That Filemark is quitting. --json: {quitting}; false when it was not running.",
    errors: ["Cancel was pressed: Filemark stayed open (canceled)."],
    examples: ["filemark app quit", "filemark app quit --json"],
    request: () => ({ cmd: "app.quit" }),
    notRunning: () => ({ quitting: false }),
    render: (r: { quitting: boolean }) => (r.quitting ? "Filemark is quitting." : "Filemark is not running."),
  },
];

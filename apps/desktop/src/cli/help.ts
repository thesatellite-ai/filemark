export interface CommandHelp {
  usage: string;
  summary: string;
  details?: string[];
  examples: string[];
}

const PROJECT_NOTE = "PROJECT is a name, an id, or a path inside the project (./docs). Left out, it is the project you are in.";
const BACKGROUND = "--background   Don't bring the window to the front.";

export const HELP: Record<string, CommandHelp> = {
  status: {
    usage: "filemark status",
    summary: "Is the app running, and which projects are open",
    details: ["Never starts the app."],
    examples: ["filemark status", "filemark status --json"],
  },
  open: {
    usage: "filemark open FILE[:LINE] [--heading TEXT] [--background]",
    summary: "Show a file in its project's window",
    details: [
      "--heading TEXT Scroll to a heading, by its text or link name.",
      BACKGROUND,
      "Given a folder, opens it as a project and adds it if it is new.",
    ],
    examples: ["filemark open docs/PLAN.md", "filemark open docs/PLAN.md:120", 'filemark open docs/PLAN.md --heading "Build order"', "filemark open ."],
  },
  search: {
    usage: "filemark search TEXT [--project PROJECT] [--limit N]",
    summary: "Find text in a project's files and file names",
    details: ["--limit N      Stop after N results (default 50).", PROJECT_NOTE],
    examples: ['filemark search "build order"', "filemark search TODO --project site --limit 10 --json"],
  },
  files: {
    usage: "filemark files [PROJECT]",
    summary: "List the files Filemark can show in a project",
    details: [PROJECT_NOTE],
    examples: ["filemark files", "filemark files site --json"],
  },
  "project list": {
    usage: "filemark project list",
    summary: "List all projects",
    examples: ["filemark project list", "filemark project list --json"],
  },
  "project add": {
    usage: "filemark project add [FOLDER...] [--name NAME] [--no-open] [--background]",
    summary: "Make a project and open it; it can have several folders, or none yet",
    details: [
      "--name NAME    Name to show (default: the first folder's name).",
      "--no-open      Only add it.",
      BACKGROUND,
      "Needs a folder or a name. Folders can be added later: filemark folder add",
      "Adding the same folders again gives back the project that has them.",
    ],
    examples: ["filemark project add .", "filemark project add ~/work/site ~/notes/site --name Site", 'filemark project add --name "Client work"'],
  },
  "project open": {
    usage: "filemark project open [PROJECT] [--background]",
    summary: "Open a project's window",
    details: [BACKGROUND, PROJECT_NOTE],
    examples: ["filemark project open site", "filemark project open ./docs"],
  },
  "project close": {
    usage: "filemark project close [PROJECT]",
    summary: "Close a project's window; its tabs are kept",
    details: [PROJECT_NOTE],
    examples: ["filemark project close site"],
  },
  "project rename": {
    usage: "filemark project rename PROJECT NAME",
    summary: "Change a project's name",
    examples: ['filemark project rename site "Site docs"'],
  },
  "project remove": {
    usage: "filemark project remove PROJECT",
    summary: "Make Filemark forget a project; its folders are not touched",
    details: ["Its saved tabs and settings are deleted."],
    examples: ["filemark project remove site"],
  },
  "folder add": {
    usage: "filemark folder add FOLDER [--project PROJECT]",
    summary: "Add a folder to a project",
    details: [PROJECT_NOTE],
    examples: ["filemark folder add ~/notes/site --project site"],
  },
  "folder remove": {
    usage: "filemark folder remove FOLDER [--project PROJECT]",
    summary: "Take a folder out of a project; the folder is not touched",
    details: ["A project keeps its name when its last folder is taken out.", PROJECT_NOTE],
    examples: ["filemark folder remove ~/notes/site --project site"],
  },
  "tab list": {
    usage: "filemark tab list [PROJECT]",
    summary: "List a project's tabs",
    details: [PROJECT_NOTE],
    examples: ["filemark tab list", "filemark tab list site --json"],
  },
  "tab close": {
    usage: "filemark tab close FILE",
    summary: "Close a file's tab",
    examples: ["filemark tab close docs/PLAN.md"],
  },
};

export function overview(): string {
  const width = Math.max(...Object.keys(HELP).map((k) => k.length)) + 2;
  return [
    "Filemark: read your projects' documents.",
    "",
    "Usage: filemark COMMAND [options]",
    "",
    "Commands:",
    ...Object.entries(HELP).map(([name, h]) => `  ${name.padEnd(width)}${h.summary}`),
    "",
    "Options for every command:",
    "  --json      Print {\"ok\":true,\"data\":…} or {\"ok\":false,\"error\":…}",
    "  -h, --help  Help and examples for a command",
    "",
    "Examples:",
    "  filemark project add .",
    "  filemark open docs/PLAN.md:120",
    "  filemark search \"build order\" --json",
    "",
    "Exit codes: 0 done, 1 failed, 2 wrong usage.",
  ].join("\n");
}

export function commandHelp(name: string): string {
  const h = HELP[name]!;
  return [
    `Usage: ${h.usage}`,
    "",
    `${h.summary}.`,
    ...(h.details ? ["", ...h.details.map((d) => `  ${d}`)] : []),
    "  --json         Print the result as JSON.",
    "",
    "Examples:",
    ...h.examples.map((e) => `  ${e}`),
  ].join("\n");
}

import { statSync } from "node:fs";
import { flag, folderKey, isGithub, option, splitLine, toPath, toProject, UsageError, wholeNumber } from "../args";
import type { EntryChoices, PaletteEntry, PaneInfo, RunResult, SideAction, SideInfo } from "../../shared/requests/core";
import { addedText, columns, type FromGithub, githubText, keptText, onlyText, plural, projectLines, short, type ProjectInfo } from "../render";
import { appFiles } from "../connection";
import { readSettingsFile } from "../../main/settingsFile";
import type { SettingsFileCheck } from "../../shared/contract";
import { settingsNotesText, settingsProblemText } from "./settingsFile";
import type { ArgSpec, CommandSpec, OptionSpec } from "../spec";
import { fromFileUrl } from "../../shared/linkRules";
import { isLinkText, readGithubLink, repoName } from "../../shared/githubLink";


/** The side commands that change something, and what each sends. */
const SIDE_ACTIONS: { name: string; summary: string; args?: ArgSpec[]; details: string[]; examples: string[]; action(arg: string | undefined): SideAction }[] = [
  {
    name: "open",
    summary: "Show the shown file on the other side too, and make that side active",
    details: ["With one side, a second one opens on the right. To open another file there: filemark open FILE --side"],
    examples: ["filemark side open", "filemark side open --project site --json"],
    action: () => ({ kind: "open" }),
  },
  {
    name: "focus",
    summary: "Make the other side (or SIDE) the active one, the one keys and commands act on",
    args: [{ name: "SIDE", summary: "left or right. Left out: the other side.", optional: true }],
    details: ["view set acts on the active side, on the file it shows, so to change it on one side: filemark side focus right, then filemark view set mode raw"],
    examples: ["filemark side focus", "filemark side focus left"],
    action(arg) {
      if (arg === undefined) return { kind: "focus" };
      if (arg !== "left" && arg !== "right") throw new UsageError(`SIDE is left or right, not "${arg}".`);
      return { kind: "focus", side: arg };
    },
  },
  {
    name: "move",
    summary: "Move the shown tab to the other side",
    details: ["When it was the last tab of its side, that side closes."],
    examples: ["filemark side move", "filemark side move --project site --json"],
    action: () => ({ kind: "move" }),
  },
  {
    name: "close",
    summary: "Close the side that is not active; its tabs move to the active side",
    details: ["Its tabs join the active side after that side's own tabs; pinned ones stay pinned, a preview tab becomes a normal one, and the shown file does not change. With one side it does nothing."],
    examples: ["filemark side close", "filemark side close --project site --json"],
    action: () => ({ kind: "close" }),
  },
  {
    name: "together",
    summary: "Scroll both sides together, or each on its own",
    args: [{ name: "VALUE", summary: "on or off." }],
    details: [
      "The side you scroll leads and the other follows: headings both files have line up, else the same share of each file. Kept with the two sides; it starts off.",
    ],
    examples: ["filemark side together on", "filemark side together off --project site"],
    action(arg) {
      if (arg !== "on" && arg !== "off") throw new UsageError(`VALUE is on or off, not "${arg}".`);
      return { kind: "together", on: arg === "on" };
    },
  },
  {
    name: "share",
    summary: "Set how much of the width the left side takes",
    args: [{ name: "PERCENT", summary: "20 to 80. 50 makes both sides the same width." }],
    details: ["The same as dragging the line between the sides."],
    examples: ["filemark side share 60", "filemark side share 50 --project site --json"],
    action: (arg) => ({ kind: "share", percent: wholeNumber(arg!.replace(/%$/, ""), "PERCENT") }),
  },
];

function paneText(name: string, pane: PaneInfo, active: boolean): string {
  const view = pane.view && pane.view !== "rendered" ? ` (${pane.view} view)` : "";
  const head = `${name}${active ? " (active)" : ""}: ${pane.active ? short(pane.active) : "no file"}${view}`;
  const others = pane.tabs.filter((t) => t !== pane.active).map(short);
  return others.length ? `${head}\n  also ${others.join(", ")}` : head;
}

function sideText(s: SideInfo): string {
  if (!s.right) return `One side in ${s.project}. ${paneText("Shows", s.left, false)}`;
  const lines = [`Side by side in ${s.project}, left ${s.leftShare}% of the width.`, paneText("Left", s.left, s.active === "left"), paneText("Right", s.right, s.active === "right")];
  if (s.together) lines.push("The sides scroll together.");
  if (s.hidden) lines.push(`The ${s.hidden} side is hidden: the window has no room for both. It shows again when there is room, or now with: filemark side focus`);
  return lines.join("\n");
}

/** Words that many commands share. */
export const PROJECT_ARG: ArgSpec = {
  name: "PROJECT",
  summary: "A name, an id, or a path inside the project (./docs). Left out, it is the project you are in.",
  optional: true,
};
/** The same, when it must be given. */
export const PROJECT_NAMED: ArgSpec = { name: "PROJECT", summary: "A name, an id, or a path inside the project (./docs)." };
export const PROJECT_OPTION: OptionSpec = { value: "PROJECT", summary: "Name, id or a path inside it. Default: the project you are in." };
export const BACKGROUND: OptionSpec = { summary: "Don't bring the window to the front." };
/** The other way to name a file, wherever FILE stands. */
export const BY_FOLDER_NAME = "FOLDER/FILE with the folder's name in the sidebar works from anywhere (guides/setup.md), which is the way to name a file of a GitHub folder. A file at that path from here comes first.";
export const FILE_ARG: ArgSpec = { name: "FILE", summary: "Path of a file in a project, or its folder's name in the sidebar and the path inside it (guides/setup.md)." };
export const NO_PROJECT = "No project matches PROJECT, or more than one does (then use its id).";
export const NOT_OPEN = "The project is not open: it says which command opens it.";

export const GROUP_OPTION: OptionSpec = { value: "GROUP", summary: "A tab group: its name, its number (1 is Default) or its id." };

/** For links to GitHub, in the commands that take one. */
export const ACCOUNT_OPTION: OptionSpec = { value: "NAME", summary: "Use only this account of gh for a link. Left out, every way to reach it is tried." };
export const NO_ACCESS = "No account can see the repository, or there is none (no_access): it says which were tried.";
export const OFFLINE = "GitHub can't be reached (offline).";
const LINK_DETAILS = [
  "A link is the address of a repository, of a folder in it (…/tree/BRANCH/FOLDER) or of a file (…/blob/BRANCH/FILE), or git@github.com:OWNER/REPO.git. OWNER/REPO works too when there is no such folder here.",
  "The files are fetched first, which can take a while; Ctrl+C stops it and leaves nothing. A folder's link gets only that folder.",
];
/** Names the repository, never the link as typed: that may hold a password. */
const getting = (links: string[] | undefined): string | undefined => {
  const names = (links ?? []).flatMap((l) => {
    const read = readGithubLink(l);
    return read.ok ? [repoName(read.link)] : [];
  });
  return links?.length ? `Getting ${names.join(", ") || "it"} from GitHub…` : undefined;
};

interface FolderInfo {
  name: string;
  ownName: string;
  path: string;
  missing: boolean;
  files: number;
  /** Set when single files were added: the project has only these of the folder. */
  only?: string[];
  github?: FromGithub;
}

interface WindowInfo {
  focused: boolean;
  visible: boolean;
  fullScreen: boolean;
  bounds: { x: number; y: number; width: number; height: number };
  zoom: number;
}

const folderText = (f: FolderInfo): string =>
  `${f.name}  ${short(f.path)}  ${f.missing ? "(not found)" : plural(f.files, "file")}${onlyText(f)}${githubText(f)}${f.name === f.ownName ? "" : `  (own name: ${f.ownName})`}`;

export const windowText = (w: WindowInfo): string =>
  [w.focused ? "in front" : w.visible ? "open" : "open, hidden", w.fullScreen && "full screen", `${w.bounds.width}×${w.bounds.height}`, `zoom ${w.zoom}%`].filter(Boolean).join(", ");

export const coreCommands: CommandSpec[] = [
  {
    name: "status",
    runs: "reads",
    summary: "Is the app running, its version and which projects are open",
    details: ["Never starts the app.", "It also says when settings.jsonc has a mistake: the line and why (more: filemark settings check)."],
    output:
      "Version, process id, open projects, the log file, and the settings file when something in it is wrong. --json: {running, version, pid, projects (count), open: [project], log, settings: {path, ok, errors, warnings, notes}}; {running: false, log, settings} when it is not running. errors and warnings: [{line, column, name, reason}]; notes: what this start changed in the file by itself (values Filemark 0.1.1 set after the move), left out when none.",
    examples: ["filemark status", "filemark status --json"],
    request: () => ({ cmd: "status" }),
    notRunning: () => ({ running: false, log: appFiles.log, settings: readSettingsFile(appFiles.path).check }),
    render(s: { running: boolean; version: string; pid: number; projects: number; open: ProjectInfo[]; log: string; settings?: SettingsFileCheck }) {
      const log = `Log: ${short(s.log)}`;
      const settings = s.settings ? [settingsProblemText(s.settings), settingsNotesText(s.settings)].filter(Boolean).join("\n") : "";
      const tail = settings ? `\n${settings}` : "";
      if (!s.running) return `Filemark is not running.\n${log}${tail}`;
      const open = s.open.length ? `Open:\n${s.open.map(projectLines).join("\n")}` : "No project is open.";
      return `Filemark ${s.version} is running (pid ${s.pid}), ${s.projects} project${s.projects === 1 ? "" : "s"}.\n${open}\n${log}${tail}`;
    },
  },
  {
    name: "open",
    runs: "starts",
    summary: "Show a file in its project's window",
    args: [{ name: "FILE[:LINE]", summary: "The file, and a line to scroll to. The file is a path, or its folder's name in the sidebar and the path inside it. A folder opens as a project and is added if it is new." }],
    options: {
      heading: { value: "TEXT", summary: "Scroll to a heading, by its text or link name." },
      group: { ...GROUP_OPTION, summary: "Open it in this tab group, and show that group: the window switches to it." },
      side: { summary: "Show it on the other side (side by side), which opens when there is one side." },
      background: { summary: "Don't bring the window to the front. The window still shows the file (and the group of --group) in place of what it showed." },
    },
    details: [
      "Without --group it opens in the group that is shown now. Works with the window closed: it opens.",
      "It opens on the active side, the one with the marked tab, unless --side is given.",
      BY_FOLDER_NAME,
      "Folder names: filemark folder list. Full paths: filemark files.",
      "open always changes what the window shows. To add a tab and leave the view alone: filemark tab add FILE [--group GROUP]",
    ],
    output:
      "Which project shows it. --json: {project, projectId, path, target: {line, heading}, shown, missed}; missed: {line, lines} only when LINE is past the end, where it opens at the last line (exit 0). For a folder: the project, as project add prints it.",
    errors: ["The file is in no project: it prints the command that adds its folder.", "FOLDER/FILE fits files of several folders (ambiguous): it lists their full paths.", "No heading with that text: the file still opens, at the top; it lists the headings."],
    examples: ["filemark open docs/PLAN.md", "filemark open docs/PLAN.md:120", 'filemark open docs/PLAN.md --heading "Build order" --group Review', "filemark open docs/API.md --side", "filemark open guides/setup.md --background", "filemark open . --background"],
    request(typed) {
      const background = flag(typed, "background");
      const heading = option(typed, "heading");
      const group = option(typed, "group");
      const beside = flag(typed, "side");
      const { path, line } = splitLine(fromFileUrl(typed.args[0]!));
      if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
        if (heading !== undefined) throw new UsageError("--heading needs a file, not a folder.");
        if (group !== undefined) throw new UsageError("--group needs a file, not a folder.");
        if (beside) throw new UsageError("--side needs a file, not a folder.");
        return { cmd: "project.add", paths: [path], open: true, background };
      }
      if (line !== undefined && heading !== undefined) throw new UsageError("Use a line or --heading, not both.");
      const target = { ...(line !== undefined && { line }), ...(heading !== undefined && { heading }), ...(beside && { beside }) };
      return { cmd: "file.open", path, target, background, ...(group !== undefined && { group }) };
    },
    render(data: ProjectInfo | { path: string; project: string; shown: boolean; missed?: { line: number; lines: number } }) {
      if ("created" in data) return addedText(data);
      const f = data as { path: string; project: string; shown: boolean; missed?: { line: number; lines: number } };
      const opened = `Opened ${short(f.path)} in ${f.project}${f.shown ? "" : " (the window has not confirmed it yet)"}`;
      if (!f.missed) return opened;
      return `${opened}\nLine ${f.missed.line} is not in the file, which has ${plural(f.missed.lines, "line")}: it shows the last line.`;
    },
  },
  {
    name: "files",
    runs: "reads",
    summary: "List the files Filemark can show in a project",
    args: [PROJECT_ARG],
    output: "One path per line. --json: [{path, relPath, size, mtimeMs}].",
    errors: [NO_PROJECT],
    examples: ["filemark files", "filemark files site --json"],
    request: (typed) => ({ cmd: "file.list", project: toProject(typed.args[0]) }),
    render: (files: { path: string }[]) => files.map((f) => f.path).join("\n") || "No files that Filemark can show.",
  },
  {
    name: "project list",
    runs: "reads",
    summary: "List all projects",
    output: "● open or ○ closed, name, id and folders. --json: [{id, name, open, folders: [{path, label, missing}], lastOpenedAt}].",
    examples: ["filemark project list", "filemark project list --json"],
    request: () => ({ cmd: "project.list" }),
    render: (list: ProjectInfo[]) => (list.length ? list.map(projectLines).join("\n") : "No projects yet. Add one: filemark project add ."),
  },
  {
    name: "project add",
    runs: "starts",
    summary: "Make a project and open it; it can have several folders, or none yet",
    args: [{ name: "FOLDER", summary: "Its folders, or links to GitHub.", optional: true, many: true }],
    options: {
      name: { value: "NAME", summary: "Name to show (default: the first folder's name, with a number when a project has it already)." },
      "no-open": { summary: "Only add it." },
      account: ACCOUNT_OPTION,
      background: BACKGROUND,
    },
    details: ["Needs a folder, a link or a name. Folders can be added later: filemark folder add", "Adding the same folders again gives back the project that has them.", ...LINK_DETAILS],
    output: "Added, or Already a project, with its folders. --json: the project, with created.",
    errors: ["A folder is not there, or is a file. For a project without a folder give --name.", "Another project has that name already (capitals and accents aside): nothing is added.", NO_ACCESS, OFFLINE],
    examples: ["filemark project add .", "filemark project add ~/work/site ~/notes/site --name Site", 'filemark project add --name "Client work"', "filemark project add https://github.com/acme/guides", "filemark project add https://github.com/acme/site/tree/main/docs --name Docs"],
    request(typed) {
      const name = option(typed, "name");
      if (typed.args.length === 0 && !name?.trim()) throw new UsageError("Give a folder, or a name with --name.");
      const links = typed.args.filter(isGithub);
      const account = option(typed, "account");
      if (account !== undefined && links.length === 0) throw new UsageError("--account is for links to GitHub.");
      return {
        cmd: "project.add",
        paths: typed.args.filter((a) => !isGithub(a)).map(toPath),
        ...(links.length && { links }),
        ...(name !== undefined && { name }),
        ...(account !== undefined && { account }),
        open: !flag(typed, "no-open"),
        background: flag(typed, "background"),
      };
    },
    waiting: (r) => (r.cmd === "project.add" ? getting(r.links) : undefined),
    render: addedText,
  },
  {
    name: "project open",
    runs: "starts",
    summary: "Open a project's window",
    args: [PROJECT_ARG],
    options: { background: BACKGROUND },
    output: "Opened NAME. --json: the project.",
    errors: [NO_PROJECT],
    examples: ["filemark project open site", "filemark project open ./docs --background"],
    request: (typed) => ({ cmd: "project.open", project: toProject(typed.args[0]), background: flag(typed, "background") }),
    render: (p: ProjectInfo) => `Opened ${p.name}`,
  },
  {
    name: "project close",
    runs: "window",
    summary: "Close a project's window; its tabs are kept",
    args: [PROJECT_ARG],
    details: ["With unsaved text the window asks Save, Don't Save or Cancel first, and the command waits for the answer. Cancel keeps it open: the command then fails with canceled (exit 1)."],
    output: "Closed NAME, or that it was not open. --json: the project, with wasOpen.",
    errors: [NO_PROJECT, "Cancel was pressed: the window stayed open (canceled)."],
    examples: ["filemark project close site", "filemark project close --json"],
    request: (typed) => ({ cmd: "project.close", project: toProject(typed.args[0]) }),
    render: (p: ProjectInfo) => (p.wasOpen ? `Closed ${p.name}` : `${p.name} was not open`),
  },
  {
    name: "project rename",
    runs: "starts",
    summary: "Change a project's name",
    args: [PROJECT_NAMED, { name: "NAME", summary: "The new name." }],
    output: "Renamed to NAME. --json: the project.",
    errors: [NO_PROJECT, "The name is empty.", "Another project has that name already (capitals and accents aside)."],
    examples: ['filemark project rename site "Site docs"', "filemark project rename ./docs Notes --json"],
    request: (typed) => ({ cmd: "project.rename", project: toProject(typed.args[0]), name: typed.args[1]! }),
    render: (p: ProjectInfo) => `Renamed to ${p.name}`,
  },
  {
    name: "project remove",
    runs: "starts",
    summary: "Make Filemark forget a project; your folders are not touched",
    // Always named: forgetting "the project I am in" by accident is too easy.
    args: [PROJECT_NAMED],
    details: ["Its saved tabs, groups and settings are deleted. It does not ask first.", "Copies from GitHub that no other project uses are deleted, unless there are changes of yours in them: then they are kept, and it says where."],
    output: "Removed NAME. --json: the project, with kept: which copy from GitHub was kept and why, or null.",
    errors: [NO_PROJECT],
    examples: ["filemark project remove site", "filemark project remove p_8f2c --json"],
    request: (typed) => ({ cmd: "project.remove", project: toProject(typed.args[0]) }),
    render: (p: ProjectInfo) => `Removed ${p.name} from Filemark. Folders of yours were not touched.${keptText(p)}`,
  },
  {
    name: "project show",
    runs: "reads",
    summary: "Show everything about a project: folders, groups, tabs and its window",
    args: [PROJECT_ARG],
    output: "Folders with their file counts, groups (▸ shown, locked), the tabs of the shown group and the window's state. --json: the project with folders: [{id, name, ownName, path, missing, files}], groups: [{id, name, number, locked, shown, tabs}], tabs: [{path, active}], window: {focused, visible, fullScreen, bounds, zoom} or null when closed.",
    errors: [NO_PROJECT],
    examples: ["filemark project show", "filemark project show site --json"],
    request: (typed) => ({ cmd: "project.show", project: toProject(typed.args[0]) }),
    render(p: Omit<ProjectInfo, "folders"> & { folders: FolderInfo[]; groups: { name: string; number: number; locked: boolean; shown: boolean; tabs: number }[]; tabs: { path: string; active: boolean }[]; window: WindowInfo | null }) {
      return [
        `${p.name}  ${p.id}`,
        `Window: ${p.window ? windowText(p.window) : "closed"}`,
        "Folders:",
        ...(p.folders.length ? p.folders.map((f) => `  ${folderText(f)}`) : ["  (none yet)"]),
        "Groups:",
        ...p.groups.map((g) => `  ${g.shown ? "▸" : " "} ${g.number}  ${g.name}  ${plural(g.tabs, "tab")}${g.locked ? "  (locked)" : ""}`),
        "Tabs of the shown group:",
        ...(p.tabs.length ? p.tabs.map((t) => `  ${t.active ? "▸" : " "} ${short(t.path)}`) : ["  (none)"]),
      ].join("\n");
    },
  },
  {
    name: "folder add",
    runs: "starts",
    summary: "Add a folder, a single file or a link to GitHub to a project",
    args: [{ name: "FOLDER", summary: "The folder to add, or one file: the rest of its folder stays out. Or a link to GitHub." }],
    options: { project: PROJECT_OPTION, account: ACCOUNT_OPTION },
    details: [
      "A file is listed under its folder's name, alone. More files of that folder join it; adding the folder itself brings the rest.",
      "The same as dropping it on the project's window, which also opens a file.",
      ...LINK_DETAILS,
    ],
    output: "The project and its folders; (only NAMES) follows one with single files. --json: the project.",
    errors: [NO_PROJECT, "The folder or file is not there.", "Filemark can't show this kind of file.", NO_ACCESS, OFFLINE],
    examples: ["filemark folder add ~/notes/site --project site", "filemark folder add ../shared", "filemark folder add ~/Downloads/report.md --project site", "filemark folder add https://github.com/acme/site/tree/main/docs --project site", "filemark folder add acme/private-notes --account work"],
    request(typed) {
      const project = toProject(option(typed, "project"));
      const what = typed.args[0]!;
      const account = option(typed, "account");
      if (isGithub(what)) return { cmd: "folder.get", project, link: what, ...(account !== undefined && { account }) };
      if (account !== undefined) throw new UsageError("--account is for links to GitHub.");
      return { cmd: "folder.add", project, path: toPath(what) };
    },
    waiting: (r) => (r.cmd === "folder.get" ? getting([r.link]) : undefined),
    render: projectLines,
  },
  {
    name: "folder remove",
    runs: "starts",
    summary: "Take a folder out of a project; the folder is not touched",
    args: [{ name: "FOLDER", summary: "The folder to take out, a file that was added by itself, or the link of a folder from GitHub." }],
    options: { project: PROJECT_OPTION },
    details: ["A project keeps its name when its last folder is taken out. Its tabs are closed in every group.", "The review notes on its files go with it. To keep them, first: filemark review notes FILE", "A copy from GitHub that no other project uses is deleted, unless there are changes of yours in it: then it is kept, and it says where."],
    output: "The project and its folders. --json: the project, with kept: which copy from GitHub was kept and why, or null.",
    errors: [NO_PROJECT, "The folder is not in the project, or the file was not added by itself."],
    examples: ["filemark folder remove ~/notes/site --project site", "filemark folder remove ./drafts", "filemark folder remove https://github.com/acme/site/tree/main/docs"],
    request: (typed) => ({ cmd: "folder.remove", project: toProject(option(typed, "project")), path: isLinkText(typed.args[0]!) ? typed.args[0]! : toPath(typed.args[0]!) }),
    render: (p: ProjectInfo) => `${projectLines(p)}${keptText(p)}`,
  },
  {
    name: "folder list",
    runs: "reads",
    summary: "List a project's folders with their names in the sidebar",
    args: [PROJECT_ARG],
    output: "Name in the sidebar, path and number of files per folder. --json: [{id, name, ownName, path, missing, files}], with only: [names] for a folder that has just those files in the project, and github: {repo, ref, refKind, dir, url, commit, updatedAt, account, problem, edits, busy} for one from GitHub.",
    errors: [NO_PROJECT],
    examples: ["filemark folder list", "filemark folder list site --json"],
    request: (typed) => ({ cmd: "folder.list", project: toProject(typed.args[0]) }),
    render: (list: FolderInfo[]) => (list.length ? list.map(folderText).join("\n") : "This project has no folders yet. Add one: filemark folder add FOLDER"),
  },
  {
    name: "folder rename",
    runs: "starts",
    summary: "Change the name a folder has in the sidebar; the folder on disk keeps its name",
    args: [
      { name: "FOLDER", summary: "Its path, or its name in the sidebar now." },
      { name: "NAME", summary: 'The name to show. "" goes back to the folder\'s own name.' },
    ],
    options: { project: PROJECT_OPTION },
    output: "The folder as folder list prints it. --json: {id, name, ownName, path, missing, files}.",
    errors: [NO_PROJECT, "The project has no such folder: it lists its folders."],
    examples: ["filemark folder rename ./notes Garden", 'filemark folder rename Garden "" --project site'],
    request: (typed) => ({ cmd: "folder.rename", project: toProject(option(typed, "project")), path: folderKey(typed.args[0]!), name: typed.args[1]! }),
    render: folderText,
  },
  ...(["expand", "collapse"] as const).map((word): CommandSpec => ({
    name: `folder ${word}`,
    runs: "window",
    summary: word === "expand" ? "Open a folder in the sidebar, so its files show" : "Close a folder in the sidebar",
    args: [{ name: "FOLDER", summary: "A folder of the project (its path, its name in the sidebar or its GitHub link), or the path of a folder inside one." }],
    options: { project: PROJECT_OPTION },
    details: [word === "expand" ? "The folders around it open too." : "Its own folders keep how they were.", "For every folder at once: filemark view set folders expanded, or collapsed."],
    output: "What it did. --json: {project, path, open}.",
    errors: [NO_PROJECT, NOT_OPEN, "The project has no such folder."],
    examples: [`filemark folder ${word} ./docs/guides`, `filemark folder ${word} Garden --project site --json`],
    request: (typed) => ({ cmd: "folder.expand", project: toProject(option(typed, "project")), path: folderKey(typed.args[0]!), open: word === "expand" }),
    render: (r: { project: string; path: string; open: boolean }) => `${r.project}: ${short(r.path)} is ${r.open ? "open" : "closed"} in the sidebar.`,
  })),
  {
    name: "folder rescan",
    runs: "window",
    summary: "Look at every folder of an open project again, for changes the app missed",
    args: [PROJECT_ARG],
    details: ["A closed project needs none: its files are read from disk each time."],
    output: "How many files had changed. --json: {project, open, changed}.",
    errors: [NO_PROJECT],
    examples: ["filemark folder rescan", "filemark folder rescan site --json"],
    request: (typed) => ({ cmd: "folder.rescan", project: toProject(typed.args[0]) }),
    render: (r: { project: string; open: boolean; changed: number }) =>
      !r.open ? `${r.project} is not open; its files are read from disk each time.` : r.changed ? `Found ${plural(r.changed, "changed file")}.` : "Everything was up to date.",
  },
  {
    name: "side show",
    runs: "reads",
    summary: "Show both sides of the window: each side's tabs, and which is active",
    options: { project: PROJECT_OPTION },
    details: ["Works with the window closed: it reads the saved tabs."],
    output: "Each side's shown file and tabs, the active one marked, and its view when not rendered. --json: {project, split, active (left or right), leftShare (percent), left: {tabs, active, view}, right: {tabs, active, view} or null, hidden (the side not shown because the window has no room for both, or null), together (the sides scroll together)}. view is how that side's shown file is drawn: rendered, raw or github, or null when it shows none. A hidden side keeps its tabs and place.",
    errors: [NO_PROJECT],
    examples: ["filemark side show", "filemark side show --project site --json"],
    request: (typed) => ({ cmd: "side.show", project: toProject(option(typed, "project")) }),
    render: sideText,
  },
  ...SIDE_ACTIONS.map(({ name, summary, args, details, examples, action }): CommandSpec => ({
    name: `side ${name}`,
    runs: "window",
    summary,
    ...(args && { args }),
    options: { project: PROJECT_OPTION },
    details: [...details, "The window must be open."],
    output: "Both sides afterwards, as side show prints them. --json: the same fields.",
    errors: [NO_PROJECT, NOT_OPEN, "There is nothing to do it to (no file shown, one side only): it says what would work."],
    examples,
    request: (typed) => ({ cmd: "side.change", project: toProject(option(typed, "project")), action: action(typed.args[0]) }),
    render: sideText,
  })),
  {
    name: "commands",
    runs: "window",
    summary: "List every entry of the command palette, with its id for filemark run",
    options: { project: PROJECT_OPTION },
    details: ["Asks the project's window, which must be open. Entries that are not available right now are listed too."],
    output: "id, title, keys and notes (not now, wants a value) per line, by palette group. --json: [{id, title, group, keys, available, wantsValue, listed}].",
    errors: [NO_PROJECT, NOT_OPEN],
    examples: ["filemark commands", "filemark commands --project site --json"],
    request: (typed) => ({ cmd: "commands", project: toProject(option(typed, "project")) }),
    render(entries: PaletteEntry[]) {
      const groups = [...new Set(entries.map((e) => e.group))];
      return groups
        .map((group) => {
          const rows = entries
            .filter((e) => e.group === group)
            .map((e) => {
              const notes = [!e.available && "not now", e.wantsValue && "wants a value", !e.listed && "key only"].filter(Boolean).join(", ");
              return [e.id, e.title, e.keys.join(" "), notes ? `(${notes})` : ""];
            });
          return `${group}:\n${columns(rows).replace(/^/gm, "  ")}`;
        })
        .join("\n\n");
    },
  },
  {
    name: "run",
    runs: "starts",
    summary: "Run one entry of the command palette, by its id",
    args: [
      { name: "ID", summary: "The entry's id, from filemark commands." },
      { name: "VALUE", summary: "Answers the list or line the entry opens; one per step when it opens several in a row.", optional: true, many: true },
    ],
    options: {
      choices: { summary: "Only list what the entry takes next (after the VALUEs given), without running it." },
      yes: { summary: "For an entry that asks before it acts (remove a project or folder): yes." },
      project: PROJECT_OPTION,
    },
    details: [
      "Every palette entry works, also ones added to the app later. The window must be open; run never opens it.",
      "A VALUE is a choice's title, its path for a file, or its id; a unique part of a title works too.",
      "Entries that open a page in the window (settings, help, new project) open it there.",
    ],
    output: "Done: TITLE, and what the window said. --json: {id, title, message, windowClosed}; with --choices: {id, choices: {kind: list, prompt, choices: [{value, title, detail, mark}]} or {kind: text, prompt, value} or {kind: none}}.",
    errors: [
      NO_PROJECT,
      NOT_OPEN,
      "No entry with that id: it suggests the nearest ones.",
      "The entry is not available right now, needs a VALUE, or has no such choice.",
      "The entry asks first and --yes was not given: nothing was done.",
      "The window showed an error while doing it: that error.",
    ],
    examples: [
      "filemark run light-dark",
      "filemark run go-to-file docs/PLAN.md",
      "filemark run theme --choices",
      "filemark run remove-folder drafts --yes --project site",
    ],
    request: (typed) => ({
      cmd: "run",
      project: toProject(option(typed, "project")),
      id: typed.args[0]!,
      values: typed.args.slice(1),
      choices: flag(typed, "choices"),
      confirmed: flag(typed, "yes"),
    }),
    render(data: RunResult | { id: string; choices: EntryChoices }) {
      if ("choices" in data) return choicesText(data.id, data.choices);
      if (data.windowClosed) return `Done: ${data.id}. The window closed.`;
      return `Done: ${data.title}${data.message ? `\n${data.message}` : ""}`;
    },
  },
];

function choicesText(id: string, c: EntryChoices): string {
  if (c.kind === "none") return `"${id}" takes no value. Run it: filemark run ${id}`;
  if (c.kind === "text") return `${c.prompt}\nIt takes one line of text. Now: ${c.value || "(empty)"}`;
  if (!c.choices.length) return `${c.prompt}\nNothing to choose from right now.`;
  return `${c.prompt}\n${columns(c.choices.map((x) => [x.value, x.value === x.title ? "" : x.title, x.detail && x.detail !== x.value ? x.detail : "", x.mark ? `(${x.mark})` : ""]))}`;
}

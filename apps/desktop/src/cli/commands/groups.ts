import { flag, option, options, toPath, toProject, UsageError, wholeNumber } from "../args";
import { short } from "../render";
import type { ArgSpec, CommandSpec, OptionSpec, Typed } from "../spec";
import { FILE_ARG, NO_PROJECT, NOT_OPEN, PROJECT_ARG, PROJECT_OPTION } from "./core";

/* The answers of src/main/commands/groups.ts. */
interface GroupInfo {
  id: string;
  name: string;
  number: number;
  locked: boolean;
  shown: boolean;
  tabs: number;
  sides: { left: number; right: number } | null;
}
interface GroupsData {
  project: string;
  groups: GroupInfo[];
  group?: GroupInfo;
  removed?: string;
  /** group open: a locked group was left with changed tabs, and they were put back. */
  savedTabsBack?: boolean;
}
interface TabInfo {
  path: string;
  active: boolean;
  pinned: boolean;
  preview: boolean;
  side: "left" | "right" | null;
}
interface ListedTab extends Omit<TabInfo, "path"> {
  path: string | null;
  page: string | null;
  group: string;
}
interface TabsData {
  project: string;
  group: GroupInfo;
  tabs: TabInfo[];
  unsaved: boolean;
}

const GROUP_ARG: ArgSpec = { name: "GROUP", summary: "Its name, its number in the list (1 is Default) or its id." };
const GROUP_OPTION: OptionSpec = { value: "GROUP", summary: "Name, number (1 is Default) or id of a group." };
const NO_GROUP = "No group matches GROUP: it lists the groups.";
const NOT_A_TAB = "The file is not open in the shown group.";
const DEFAULT_FIXED = "Default can't be renamed, deleted, moved or locked.";

const GROUPS_JSON = "--json: {project, projectId, shown (id), groups: [{id, name, number, locked, shown, tabs (count, both sides), sides ({left, right} counts during side by side, else null)}]";
const TABS_JSON = "--json: {project, projectId, group: {id, name, number, locked, shown, tabs, sides}, tabs: [{path, active, pinned, preview, side (left or right during side by side, else null)}], unsaved (true when a locked group shows tabs it does not keep)}; during side by side both sides are listed, the active one first";
/** What happens to a tab put in or taken out of a locked group. */
const LOCKED_TABS = "A locked group changes only while the window shows it, and the change is not saved until filemark group save. Otherwise the command is refused and says what to run first.";
const LOCKED_REFUSED = "The group is locked and the window does not show it: it lists the commands to run first.";

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

function groupLine(g: GroupInfo): string {
  const sides = g.sides ? ` (left ${g.sides.left}, right ${g.sides.right})` : "";
  return `${g.shown ? "▸" : " "} ${g.number}  ${g.name}  ${plural(g.tabs, "tab")}${sides}${g.locked ? ", locked" : ""}`;
}

const groupList = (d: GroupsData): string => [`Groups of ${d.project}:`, ...d.groups.map(groupLine)].join("\n");

/** A tab of `tab list`: a page shows its name and "(page)". */
const listedLine = (t: ListedTab): string =>
  t.page === null ? tabLine({ ...t, path: t.path ?? "" }) : `${t.active ? "▸" : " "} ${t.page}  (page${t.pinned ? ", pinned" : ""})`;

/** "▸ path", with "(pinned)" or "(preview)" after it when it is one. */
const tabLine = (t: TabInfo): string => `${t.active ? "▸" : " "} ${t.path}${t.pinned ? "  (pinned)" : t.preview ? "  (preview)" : ""}`;

/** Tabs one side after the other, each side under its name during side by side. */
function bySide<T extends { side: "left" | "right" | null }>(tabs: T[], line: (t: T) => string): string[] {
  const out: string[] = [];
  let side: T["side"] | undefined;
  for (const t of tabs) {
    if (t.side !== null && t.side !== side) out.push(`${t.side === "left" ? "Left" : "Right"} side:`);
    side = t.side;
    out.push(t.side !== null ? `  ${line(t)}` : line(t));
  }
  return out;
}

function tabLines(d: TabsData): string {
  const head = `${d.group.name}${d.group.locked ? " (locked)" : ""}${d.group.shown ? ", shown" : ""}:`;
  const unsaved = d.unsaved ? [`Not saved: ${d.group.name} is locked and gets its saved tabs back when it is opened again. To keep these tabs: filemark group save`] : [];
  return [head, ...(d.tabs.length ? bySide(d.tabs, tabLine) : ["  No tabs."]), ...unsaved].join("\n");
}

/** "First line" + the groups after the change. */
const after = (first: (d: GroupsData) => string) => (d: GroupsData) => `${first(d)}\n${groupList(d)}`;

const project = (typed: Typed): string => toProject(option(typed, "project"));
/** With --project, the file is looked up in that project only. */
const inProject = (typed: Typed): { project?: string } => {
  const p = option(typed, "project");
  return p === undefined ? {} : { project: toProject(p) };
};

function groupCommand(name: string, summary: string, cmd: "group.open" | "group.remove", output: string, render: (d: GroupsData) => string, examples: string[], extra: Partial<CommandSpec> = {}): CommandSpec {
  return {
    name,
    summary,
    runs: "starts",
    args: [GROUP_ARG],
    options: { project: PROJECT_OPTION },
    output: `${output} ${GROUPS_JSON}}.`,
    errors: [NO_PROJECT, NO_GROUP],
    examples,
    request: (typed) => ({ cmd, project: project(typed), group: typed.args[0]! }),
    render,
    ...extra,
  };
}

function lockCommand(locked: boolean): CommandSpec {
  const word = locked ? "lock" : "unlock";
  return {
    name: `group ${word}`,
    runs: "starts",
    summary: locked ? "Lock a group: it goes back to its saved tabs each time it is opened" : "Unlock a group; the tabs shown now are kept",
    args: [GROUP_ARG],
    options: { project: PROJECT_OPTION },
    details: locked
      ? ["You can still open and close files in a locked group. Switching away and back, or closing and opening the project, brings its saved tabs back. Reloading the window does not.", "To change what it keeps: filemark group save"]
      : ["If it is the shown group, the tabs shown now become its tabs."],
    output: `Locked or Unlocked NAME, and the groups. ${GROUPS_JSON}, group}.`,
    errors: [NO_PROJECT, NO_GROUP, DEFAULT_FIXED],
    examples: [`filemark group ${word} Research`, `filemark group ${word} 2 --project site --json`],
    request: (typed) => ({ cmd: "group.lock", project: project(typed), group: typed.args[0]!, locked }),
    render: after((d) => `${locked ? "Locked" : "Unlocked"} ${d.group!.name}.`),
  };
}

function pinCommand(pinned: boolean): CommandSpec {
  const word = pinned ? "pin" : "unpin";
  return {
    name: `tab ${word}`,
    runs: "starts",
    summary: pinned ? "Pin a tab: it stays at the left and \"close others\" and \"close all\" keep it" : "Unpin a tab",
    args: [FILE_ARG],
    options: { project: PROJECT_OPTION },
    details: [pinned ? "Pinned tabs are small and come first, in the order they were pinned. A preview tab that is pinned is kept." : "It goes right after the pinned tabs."],
    output: `The group's tabs. ${TABS_JSON}.`,
    errors: ["The file is in no project.", NOT_A_TAB],
    examples: [`filemark tab ${word} docs/PLAN.md`, `filemark tab ${word} docs/PLAN.md --project site --json`],
    request: (typed) => ({ cmd: "tab.pin", path: toPath(typed.args[0]!), ...inProject(typed), pinned }),
    render: tabLines,
  };
}

function stepCommand(step: 1 | -1): CommandSpec {
  const word = step === 1 ? "next" : "previous";
  return {
    name: `tab ${word}`,
    runs: "starts",
    summary: `Show the ${word} tab of the shown group`,
    options: { project: PROJECT_OPTION },
    details: [`After the ${step === 1 ? "last" : "first"} tab it goes round to the ${step === 1 ? "first" : "last"}.`],
    output: `The group's tabs, ▸ before the shown one. ${TABS_JSON}.`,
    errors: [NO_PROJECT, "The group has no tabs."],
    examples: [`filemark tab ${word}`, `filemark tab ${word} --project site --json`],
    request: (typed) => ({ cmd: "tab.step", project: project(typed), step }),
    render: tabLines,
  };
}

export const groupsCommands: CommandSpec[] = [
  {
    name: "group list",
    runs: "reads",
    summary: "List a project's tab groups",
    args: [PROJECT_ARG],
    details: ["Default is always number 1. ⌃1 … ⌃9 or ⌥⌘1 … ⌥⌘9 in the window go to groups 1 … 9 (the Mac may keep ⌃1 for itself)."],
    output: `One group per line: ▸ before the shown one, number, name, tabs, locked. ${GROUPS_JSON}}.`,
    errors: [NO_PROJECT],
    examples: ["filemark group list", "filemark group list site --json"],
    request: (typed) => ({ cmd: "group.list", project: toProject(typed.args[0]) }),
    render: groupList,
  },
  {
    name: "group show",
    runs: "reads",
    summary: "List the files of a group",
    args: [GROUP_ARG],
    options: { project: PROJECT_OPTION },
    details: ["For a locked group that is not shown, these are its saved tabs."],
    output: `The group, then one path per line, ▸ before its shown file. ${TABS_JSON}.`,
    errors: [NO_PROJECT, NO_GROUP],
    examples: ["filemark group show Research", "filemark group show 2 --project site --json"],
    request: (typed) => ({ cmd: "group.show", project: project(typed), group: typed.args[0]! }),
    render: tabLines,
  },
  {
    name: "group add",
    runs: "starts",
    summary: "Make a tab group and show it",
    args: [{ name: "NAME", summary: "1 to 60 characters, not used by another group of the project (capitals don't count), not only a number." }],
    options: {
      "from-tabs": { summary: "Start with a copy of the shown tabs. The group you were in keeps them." },
      file: { value: "FILE", summary: "Add this file as a tab. Can be given more than once.", many: true },
      "no-open": { summary: "Keep showing the group you are in." },
      project: PROJECT_OPTION,
    },
    output: `Added NAME, and the groups. ${GROUPS_JSON}, group}.`,
    errors: [NO_PROJECT, "The name is empty, too long, only a number, or taken.", "A --file is not in the project."],
    examples: ['filemark group add "Release notes"', "filemark group add Review --from-tabs", "filemark group add Research --file docs/a.md --file docs/b.md --no-open"],
    request(typed) {
      const files = options(typed, "file").map(toPath);
      return { cmd: "group.add", project: project(typed), name: typed.args[0]!, fromTabs: flag(typed, "from-tabs"), files, open: !flag(typed, "no-open") };
    },
    render: after((d) => `Added ${d.group!.name}${d.group!.shown ? ", shown now" : ""}.`),
  },
  groupCommand(
    "group open",
    "Show a group in the project's window",
    "group.open",
    "Showing NAME, and the groups.",
    after((d) => `Showing ${d.group!.name}.${d.savedTabsBack ? " It is locked, so its saved tabs are back: the changes made while it was shown are gone." : ""}`),
    ["filemark group open Research", "filemark group open 2 --project site"],
    {
      details: ["Works with the window closed too: the project then opens in this group. It does not open the window or bring it to the front.", "A locked group gets its saved tabs back; it says so when its tabs had changed (group save keeps a change)."],
      output: `Showing NAME, and the groups; says when a locked group's saved tabs came back. ${GROUPS_JSON}, group, savedTabsBack (true when a locked group's changed tabs were put back)}.`,
    },
  ),
  {
    name: "group rename",
    runs: "starts",
    summary: "Rename a group",
    args: [GROUP_ARG, { name: "NAME", summary: "The new name." }],
    options: { project: PROJECT_OPTION },
    output: `Renamed to NAME, and the groups. ${GROUPS_JSON}, group}.`,
    errors: [NO_PROJECT, NO_GROUP, DEFAULT_FIXED, "The name is empty, too long, only a number, or taken."],
    examples: ['filemark group rename Research "Old research"', "filemark group rename 2 Review --project site"],
    request: (typed) => ({ cmd: "group.rename", project: project(typed), group: typed.args[0]!, name: typed.args[1]! }),
    render: after((d) => `Renamed to ${d.group!.name}.`),
  },
  groupCommand(
    "group remove",
    "Delete a group; its files are not touched",
    "group.remove",
    "Deleted NAME, and the groups.",
    after((d) => `Deleted ${d.removed}. No file was touched.`),
    ["filemark group remove Research", "filemark group remove 3 --project site --json"],
    {
      details: ["Does not ask: typing the command is the decision.", "Deleting the shown group shows Default."],
      errors: [NO_PROJECT, NO_GROUP, DEFAULT_FIXED],
      output: `Deleted NAME, and the groups. ${GROUPS_JSON}, removed (name)}.`,
    },
  ),
  {
    name: "group move",
    runs: "starts",
    summary: "Move a group to another place in the list",
    args: [GROUP_ARG, { name: "POSITION", summary: "Its new number, 2 or more: Default is always 1." }],
    options: { project: PROJECT_OPTION },
    details: ["The numbers are also the ⌃ keys in the window."],
    output: `Moved NAME, and the groups. ${GROUPS_JSON}, group}.`,
    errors: [NO_PROJECT, NO_GROUP, DEFAULT_FIXED, "POSITION is not between 2 and the number of groups."],
    examples: ["filemark group move Research 2", "filemark group move 4 2 --project site"],
    request: (typed) => ({ cmd: "group.move", project: project(typed), group: typed.args[0]!, position: wholeNumber(typed.args[1]!, "POSITION") }),
    render: after((d) => `Moved ${d.group!.name} to ${d.group!.number}.`),
  },
  lockCommand(true),
  lockCommand(false),
  {
    name: "group save",
    runs: "starts",
    summary: "Save the tabs shown now to the shown group",
    options: { project: PROJECT_OPTION },
    details: ["For a locked group: it gets these tabs back from now on. A group that is not locked saves itself."],
    output: `Saved, and the groups. ${GROUPS_JSON}, group, saved (true)}.`,
    errors: [NO_PROJECT],
    examples: ["filemark group save", "filemark group save --project site --json"],
    request: (typed) => ({ cmd: "group.save", project: project(typed) }),
    render: after((d) => `Saved ${plural(d.group!.tabs, "tab")} to ${d.group!.name}.`),
  },
  {
    name: "tab list",
    runs: "reads",
    summary: "List a project's tabs",
    args: [PROJECT_ARG],
    options: { group: { ...GROUP_OPTION, summary: "Tabs of this group. Default: the shown group." } },
    details: [
      "During side by side, the tabs of both sides, left side first; each says its side.",
      "Help, Settings, Keyboard shortcuts, settings.jsonc and compare tabs (\"a.md ↔ b.md\") are tabs too, listed as pages: they are no files of the project.",
    ],
    output:
      "The group, then one tab per line (during side by side under Left side: and Right side:), ▸ before the one each side shows, (pinned), (preview) or (page) after it. --json: [{path, page, active, pinned, preview, group (name), side (left, right, or null with one side)}]; page is the tab's name for Help, Settings, Keyboard shortcuts, settings.jsonc and compare tabs (path null, or settings.jsonc's own path), null for a file.",
    errors: [NO_PROJECT, NO_GROUP],
    examples: ["filemark tab list", "filemark tab list site --group Research --json"],
    request: (typed) => {
      const group = option(typed, "group");
      return { cmd: "tab.list", project: toProject(typed.args[0]), ...(group !== undefined && { group }) };
    },
    render: (tabs: ListedTab[]) => {
      if (!tabs.length) return "No open tabs.";
      return [`${tabs[0]!.group}:`, ...bySide(tabs, listedLine)].join("\n");
    },
  },
  {
    name: "tab show",
    runs: "starts",
    summary: "Show one of the open tabs, or any file in the preview tab",
    args: [FILE_ARG],
    options: {
      preview: { summary: "Show any file of the project in the preview tab, which the next preview replaces. A file that is a tab already is just shown." },
      project: PROJECT_OPTION,
    },
    details: [
      "Without --preview, only a file that is a tab of the shown group. To open any file: filemark open FILE --background",
      "A preview tab has slanted text. A preview opened in a locked group is not saved with the group.",
    ],
    output: `The group's tabs, ▸ before the shown one. ${TABS_JSON}.`,
    errors: ["The file is in no project.", `${NOT_A_TAB} (without --preview)`],
    examples: ["filemark tab show docs/PLAN.md", "filemark tab show docs/NOTES.md --preview", "filemark tab show docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "tab.show", path: toPath(typed.args[0]!), ...inProject(typed), ...(flag(typed, "preview") && { preview: true }) }),
    render: tabLines,
  },
  pinCommand(true),
  pinCommand(false),
  stepCommand(1),
  stepCommand(-1),
  {
    name: "tab close",
    runs: "starts",
    summary: "Close a file's tab, or all, or all others",
    args: [{ ...FILE_ARG, optional: true }],
    options: {
      all: { summary: "Close every tab of the shown group." },
      others: { summary: "Close every tab but FILE, or but the shown one." },
      right: { summary: "Close the tabs right of FILE, or of the shown one." },
      project: PROJECT_OPTION,
    },
    details: [
      "Only the shown group changes: a file that is also in another group stays open there.",
      "Pinned tabs stay with --all, --others and --right.",
      "Closed tabs can come back with: filemark tab reopen",
      "A tab with unsaved text closes without asking. The text is not saved and not lost: it stays kept, filemark file unsaved lists it, and it is there again when the file is opened.",
    ],
    output:
      "Closed PATH, or with --all, --others or --right the tabs left; then each closed file whose unsaved text is kept. --json: {project, projectId, group, tabs: [{path, active, pinned, preview}], unsavedKept: [paths]}, and path for one file.",
    errors: [NO_PROJECT, "The file has no open tab.", "Give a FILE, --all, --others or --right."],
    examples: ["filemark tab close docs/PLAN.md", "filemark tab close --others docs/PLAN.md", "filemark tab close --right", "filemark tab close --all --project site --json"],
    request(typed) {
      const file = typed.args[0];
      const all = flag(typed, "all");
      const others = flag(typed, "others");
      const right = flag(typed, "right");
      if (Number(all) + Number(others) + Number(right) > 1) throw new UsageError("Give one of --all, --others and --right.");
      if (all && file !== undefined) throw new UsageError("--all closes every tab: give no FILE and no --others.");
      if (all) return { cmd: "tab.close.all", project: project(typed) };
      if (others) return { cmd: "tab.close.others", project: project(typed), ...(file !== undefined && { keep: toPath(file) }) };
      if (right) return { cmd: "tab.close.right", project: project(typed), ...(file !== undefined && { from: toPath(file) }) };
      if (file === undefined) throw new UsageError("Give a FILE, --all or --others.");
      return { cmd: "tab.close", path: toPath(file), ...inProject(typed) };
    },
    render: (data: TabsData & { path?: string; unsavedKept: string[] }) =>
      [
        data.path !== undefined ? `Closed ${short(data.path)}` : tabLines(data),
        ...data.unsavedKept.map((path) => `Not saved, and kept: ${short(path)}. filemark file unsaved lists it; it is there again when the file is opened.`),
      ].join("\n"),
  },
  {
    name: "tab reopen",
    runs: "window",
    summary: "Open the tab closed last in the shown group again",
    options: { project: PROJECT_OPTION },
    details: ["Each group has its own closed tabs. They are kept while the window is open, also through a reload."],
    output: `The group's tabs. ${TABS_JSON}.`,
    errors: [NO_PROJECT, NOT_OPEN, "No closed tab in this group."],
    examples: ["filemark tab reopen", "filemark tab reopen --project site --json"],
    request: (typed) => ({ cmd: "tab.reopen", project: project(typed) }),
    render: tabLines,
  },
  {
    name: "tab move",
    runs: "starts",
    summary: "Move a tab to another place, or to another group",
    args: [FILE_ARG],
    options: {
      position: { value: "N", summary: "Its new place in the tab bar, from 1." },
      group: { ...GROUP_OPTION, summary: "Take it out of its group and put it in this one." },
      "from-group": { ...GROUP_OPTION, summary: "The group it is in now, shown or not; the shown group when left out." },
      project: PROJECT_OPTION,
    },
    details: ["Give --position or --group, not both.", LOCKED_TABS, "What the window shows stays as it is, even when a group named here is not shown."],
    output: `The tabs of the group it is in now. ${TABS_JSON}; after a --group move, also from: the group it left, in the same form.`,
    errors: [NOT_A_TAB, NO_GROUP, "N is not between 1 and the number of tabs.", LOCKED_REFUSED],
    examples: ["filemark tab move docs/PLAN.md --position 1", "filemark tab move docs/PLAN.md --group Research", "filemark tab move docs/PLAN.md --from-group Drafts --group Research"],
    request(typed) {
      const position = option(typed, "position");
      const group = option(typed, "group");
      if ((position === undefined) === (group === undefined)) throw new UsageError("Give --position or --group (one of them).");
      const where = position !== undefined ? { position: wholeNumber(position, "--position") } : { group: group! };
      const from = option(typed, "from-group");
      return { cmd: "tab.move", path: toPath(typed.args[0]!), ...where, ...(from !== undefined && { from }), ...inProject(typed) };
    },
    render: (d: TabsData & { from?: TabsData }) => (d.from ? `${tabLines(d)}\n${tabLines(d.from)}` : tabLines(d)),
  },
  {
    name: "tab add",
    runs: "starts",
    summary: "Add a file as a tab without showing it",
    args: [FILE_ARG],
    options: { group: { ...GROUP_OPTION, summary: "The group to add it to. Default: the shown group." }, project: PROJECT_OPTION },
    details: [
      "What the window shows does not change: not the file, not the group, not the side. Use it to give the user a file while they read another.",
      "The tab goes at the end of the group (on the active side). A file that is a tab there already stays where it is. Works with the window closed.",
      LOCKED_TABS,
      "To show a file instead: filemark open FILE --background",
    ],
    output: `The tabs of that group. ${TABS_JSON}.`,
    errors: ["The file is in no project, or is not there.", NO_GROUP, LOCKED_REFUSED],
    examples: ["filemark tab add docs/SUMMARY.md", "filemark tab add docs/SUMMARY.md --group Research --json"],
    request(typed) {
      const group = option(typed, "group");
      return { cmd: "tab.add", path: toPath(typed.args[0]!), ...(group !== undefined && { group }), ...inProject(typed) };
    },
    render: tabLines,
  },
  {
    name: "tab copy",
    runs: "starts",
    summary: "Put a file in another group too",
    args: [FILE_ARG],
    options: { group: { ...GROUP_OPTION, summary: "The group to add it to." }, project: PROJECT_OPTION },
    details: ["The shown group keeps it. Closing it in one group does not close it in the other.", "The file does not have to be open now.", LOCKED_TABS],
    output: `The tabs of that group. ${TABS_JSON}.`,
    errors: ["The file is in no project.", NO_GROUP, "--group is missing.", LOCKED_REFUSED],
    examples: ["filemark tab copy docs/PLAN.md --group Research", "filemark tab copy docs/PLAN.md --group 2 --json"],
    request(typed) {
      const group = option(typed, "group");
      if (group === undefined) throw new UsageError("Give the group: --group GROUP.");
      return { cmd: "tab.copy", path: toPath(typed.args[0]!), group, ...inProject(typed) };
    },
    render: tabLines,
  },
  {
    name: "file unread",
    runs: "reads",
    summary: "List a project's files that changed since they were last read",
    args: [PROJECT_ARG],
    details: [
      "A file is read when it is shown in the window. The sidebar marks the others with a dot.",
      "A project starts with nothing unread when its window first opens.",
    ],
    output: "One path per line. --json: {project, files: [path]}.",
    errors: [NO_PROJECT],
    examples: ["filemark file unread", "filemark file unread site --json"],
    request: (typed) => ({ cmd: "file.unread", project: toProject(typed.args[0]) }),
    render: (r: { files: string[] }) => r.files.map(short).join("\n") || "No unread files.",
  },
  {
    name: "file mark-read",
    runs: "starts",
    summary: "Mark as read: the files given, or all files of a project (Mark all as read)",
    args: [{ name: "FILE", summary: "Files to mark. Left out: every file of the project.", optional: true, many: true }],
    options: { project: PROJECT_OPTION },
    details: ["The same as Mark as read and Mark all as read at the bottom of the sidebar: the dots go away.", "Works with the window closed too."],
    output: "How many files were marked. --json: {project, files: [path], all}.",
    errors: [NO_PROJECT, "A FILE is not in the project."],
    examples: ["filemark file mark-read", "filemark file mark-read docs/PLAN.md notes/today.md", "filemark file mark-read --project site --json"],
    request(typed) {
      const paths = typed.args.map(toPath);
      const project = option(typed, "project");
      // Without --project, the files' project, else the one you are in.
      return { cmd: "file.mark-read", project: project !== undefined ? toProject(project) : (paths[0] ?? toProject(undefined)), paths };
    },
    render: (r: { project: string; files: string[]; all: boolean }) =>
      r.all ? `Marked all files of ${r.project} as read.` : `Marked ${plural(r.files.length, "file")} as read.`,
  },
];

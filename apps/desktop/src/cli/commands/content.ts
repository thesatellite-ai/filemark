import { FILTER_WORDS, SORT_KEYS, taskLabelLines } from "@filemark/tasks/pure";
import type { RevisionInfo } from "../../main/revisions";
import type { SettingInfo } from "../../main/settings";
import type { FoundTask } from "../../main/tasks";
import type { PaneSide } from "../../shared/contract";
import { SCROLL_WORDS, VIEW_VALUES, type FoldInfo, type NoteInfo, type ScrollTo, type ViewName } from "../../shared/requests/content";
import { menuClashText } from "../../shared/menuCommands";
import { fixedKeyText } from "../../shared/features/keys";
import { didYouMean } from "../../shared/nearest";
import { flag, option, splitLine, toPath, toProject, UsageError, wholeNumber } from "../args";
import { columns, plural, short } from "../render";
import type { ArgSpec, CommandSpec, OptionSpec, Typed } from "../spec";
import { settingsFileCommands } from "./settingsFile";
import { FILE_ARG, NO_PROJECT, NOT_OPEN, PROJECT_ARG, PROJECT_OPTION } from "./core";
import { MAX_READ_TEXT } from "../../shared/readLimit";

/* The answers of src/main/commands/content.ts. */
interface ViewData {
  project: string;
  side: PaneSide;
  path: string | null;
  mode: string;
  sidebar: boolean;
  contents: boolean;
  tasks: boolean;
  notes: boolean;
  history: boolean;
  reading: boolean;
  bars: boolean;
  breadcrumbs: boolean;
  folders: string;
  starredList: boolean;
  recentList: boolean;
  sidebarWidth: number;
  line: number | null;
  lastLine: number | null;
  revision: number | null;
  loading: boolean;
  zoom: number;
  fullScreen: boolean;
}
interface RevisionStatus {
  path: string;
  tracked: boolean;
  revisions: RevisionInfo[];
  saved?: number | null;
  removed?: number;
}

const NOTES_KEPT = "Notes are kept with the project, also when the window closes. To read, answer or resolve the notes of any file, open or not: review notes, review reply, review resolve.";
const SHOWN_FILE = "The window shows another file: it says how to show this one.";
const NO_FILE = "The file is in no project.";
const REVISION_ARG: ArgSpec = { name: "REVISION", summary: 'Its number, as revision list and the history panel show it (#3 is 3), or "current" for the file as it is now.' };
const REVISION_NUMBER: ArgSpec = { name: "REVISION", summary: "Its number, as revision list and the history panel show it (#3 is 3)." };
const NOTE_ARG: ArgSpec = { name: "NOTE", summary: "Its number in note list, from 1." };

const FOLDS_KEPT = "Folds are kept for each file. The window must show the file, in the rendered or GitHub view.";
const RAW_VIEW = "The raw view has no sections: it says how to switch.";
const NO_SECTION = "There is no section with that number or heading.";
const SECTION_ARG: ArgSpec = { name: "SECTION", summary: "Its number in fold list, or its heading. Left out: every section.", optional: true, many: true };

const OWN_NAMES = "theme.text-size, theme.width and theme.github-width";
const PROJECT_OWN = `A project can keep its own ${OWN_NAMES}: settings set NAME VALUE --project PROJECT. That value is not in settings.jsonc: it is kept with the project's other state, in storage/PROJECT-ID.json in Filemark's data folder (filemark app data-folder), and settings get shows it as "(this project's own)". settings reset NAME --project PROJECT takes it away. Every other setting is the same for all projects.`;
const SETTINGS_PROJECT: OptionSpec = { value: "PROJECT", summary: "As this project shows them, with its own values." };

/** --project of the settings commands. Left out: the shared settings, not the project you are in. */
function projectOf(typed: Typed): { project?: string } {
  const project = option(typed, "project");
  return project === undefined ? {} : { project: toProject(project) };
}

const onOff = (on: boolean): string => (on ? "on" : "off");

function viewText(v: ViewData): string {
  const sight = v.line === null || v.lastLine === null ? "" : v.line === v.lastLine ? ` (line ${v.line} in sight)` : ` (lines ${v.line}–${v.lastLine} in sight)`;
  const at = v.path ? `${short(v.path)}${sight}${v.loading ? ", still loading" : ""}` : "no file";
  return columns([
    ["Project", v.project],
    ["Side", v.side],
    ["File", at],
    ["Old revision", v.revision === null ? "no, the current text" : `#${v.revision}`],
    ["mode", v.mode],
    ["sidebar", onOff(v.sidebar)],
    ["contents", onOff(v.contents)],
    ["tasks", onOff(v.tasks)],
    ["notes", onOff(v.notes)],
    ["history", onOff(v.history)],
    ["reading", onOff(v.reading)],
    ["bars", onOff(v.bars)],
    ["breadcrumbs", onOff(v.breadcrumbs)],
    ["folders", v.folders],
    ["starred-list", onOff(v.starredList)],
    ["recent-list", onOff(v.recentList)],
    ["sidebar-width", String(v.sidebarWidth)],
    ["zoom", `${v.zoom}%`],
    ["full-screen", onOff(v.fullScreen)],
  ]);
}

/** What a setting takes, in a few words. */
function allowed(s: SettingInfo): string {
  if (s.type === "choice") return s.choices!.join(", ");
  if (s.type === "number") return `${s.min} to ${s.max}, steps of ${s.step}`;
  if (s.type === "on-off") return "on, off";
  if (s.type === "accounts") return "OWNER=ACCOUNT, more than one with commas between, or none";
  if (s.type === "hosts") return "host names with commas between, or none";
  return "a key such as cmd+k, shift+f, option+cmd+j, ⌥⌘J or ], or off";
}

const shownValue = (value: SettingInfo["value"]): string => (typeof value === "boolean" ? onOff(value) : value === "" ? "none" : String(value));
/** A key reads as on the keyboard ("⌥⌘R", "]"), not as stored ("Mod+Alt+KeyR"). */
const valueOf = (s: SettingInfo): string => s.valueText ?? shownValue(s.value);

function settingText(s: SettingInfo): string {
  const lines = [`${s.name} = ${valueOf(s)}${s.own === undefined ? "" : s.own ? " (this project's own)" : " (shared)"}`, `  ${s.summary}`, `  Allowed: ${allowed(s)}`, `  Default: ${s.defaultText ?? shownValue(s.default)}`];
  if (s.clashes?.length) lines.push(`  Same key as: ${s.clashes.join(", ")}. Both run on it; change one of them.`);
  for (const use of s.sameKey ?? []) lines.push(`  ${fixedKeyText(use)}`);
  if (s.menuClash && !s.sameKey?.some((use) => use.menu)) lines.push(`  ${menuClashText(s.menuClash)}`);
  return lines.join("\n");
}

const statusText = (r: RevisionStatus): string =>
  `Revisions are ${onOff(r.tracked)} for ${short(r.path)}, ${plural(r.revisions.length, "revision")} kept.`;

function revisionList(r: RevisionStatus): string {
  if (!r.revisions.length) return statusText(r);
  return `${statusText(r)}\n${columns(r.revisions.map((v) => [`#${v.number}`, v.savedAt, plural(v.lines, "line")]))}`;
}

function noteText(n: NoteInfo): string {
  const lines = n.line === null ? "" : n.lineEnd !== null && n.lineEnd !== n.line ? `lines ${n.line}–${n.lineEnd}` : `line ${n.line}`;
  const where = [lines, n.heading && `in "${n.heading}"`].filter(Boolean).join(" ");
  return `${n.number}. ${where ? `${where}: ` : ""}"${n.quote.replace(/\s+/g, " ").trim()}"\n   ${n.text}`;
}

function foldText(list: FoldInfo[]): string {
  if (!list.length) return "No sections to fold.";
  return columns(list.map((s) => [String(s.number), s.folded ? "folded" : "open", `${"#".repeat(s.level)} ${s.heading}`]));
}

const STATUS_MARK: Record<string, string> = { todo: "[ ]", wip: "[/]", done: "[x]", blocked: "[!]", question: "[?]", cancelled: "[-]" };

function taskText(t: FoundTask): string {
  const extra = [t.priority && `!${t.priority}`, t.due && `due ${t.due}`, ...t.owners.map((o) => `@${o}`), t.estimate && `&${t.estimate}`].filter(Boolean).join(" ");
  const row = `${short(t.path)}:${t.line}  ${STATUS_MARK[t.status] ?? `[${t.status}]`} ${t.text}${extra ? `  (${extra})` : ""}`;
  return [row, ...t.problems.map((p) => `    ⚠ ${p}`)].join("\n");
}

/** NAME and VALUE of `view set`, checked before the app is asked. */
function viewSetting(name: string, value: string): { name: ViewName; value: string } {
  if (!(name in VIEW_VALUES)) throw new UsageError(`"${name}" is not something view set changes.${didYouMean(name, Object.keys(VIEW_VALUES))}`);
  const known = name as ViewName;
  const choices = VIEW_VALUES[known];
  if (choices === null) return { name: known, value };
  const word = value.toLowerCase();
  if (!(choices as readonly string[]).includes(word)) throw new UsageError(`${name} can be ${choices.join(" or ")}, not "${value}".`);
  return { name: known, value: word };
}

// As with open --side: the side that is not the active one.
const SIDE_OPTION: OptionSpec = { summary: "The other side, not the active one (side by side). The focus does not move." };
const sideOption = (typed: Typed): { other?: true } => (flag(typed, "side") ? { other: true } : {});

/** Where `view scroll` goes: a word, a line number, or a heading (a leading # is dropped). */
function scrollTarget(words: string[]): ScrollTo {
  const text = words.join(" ").trim();
  if ((SCROLL_WORDS as readonly string[]).includes(text.toLowerCase())) return { kind: text.toLowerCase() as (typeof SCROLL_WORDS)[number] };
  if (/^\d+$/.test(text)) return { kind: "line", line: wholeNumber(text, "LINE") };
  const heading = text.replace(/^#+\s*/, "");
  if (!heading) throw new UsageError("Say where to scroll: top, bottom, page-up, page-down, a line number or a heading.");
  return { kind: "heading", heading };
}

/** A note's words; empty ones would make a note that says nothing. */
function noteWords(words: string[]): string {
  const text = words.join(" ").trim();
  if (!text) throw new UsageError("The note's text is empty.");
  return text;
}

export const contentCommands: CommandSpec[] = [
  {
    name: "view show",
    runs: "window",
    summary: "Show what the project's window shows: file, line, mode, panels, zoom",
    options: { project: PROJECT_OPTION, side: SIDE_OPTION },
    details: [
      "File, side, mode and the lines in sight are the side's; the panels, zoom and full screen are the window's.",
      "It answers once the view has stopped scrolling (at most 2 seconds), so right after open FILE:LINE or view scroll the lines are where the jump left them. A jump puts its line in the middle of the view, so check that it is between line and lastLine.",
    ],
    output:
      "One line each. --json: {project, side, path, line, lastLine, revision, loading, mode, sidebar, contents, tasks, notes, history, reading, bars, breadcrumbs, folders (expanded, collapsed or mixed), starredList, recentList, sidebarWidth (points), zoom (percent), fullScreen}. line and lastLine are the first and last line of the file in sight, as lines on disk, in the rendered and raw views (null in the GitHub view); revision is the old revision shown, or null; loading is true while a long file is still being read (only its first part is in the page) or a newer version of it is.",
    errors: [NO_PROJECT, NOT_OPEN, "--side with one side, or with the other side hidden for lack of room: it says what to do."],
    examples: ["filemark view show", "filemark view show --side", "filemark view show --project site --json"],
    request: (typed) => ({ cmd: "view.show", project: toProject(option(typed, "project")), ...sideOption(typed) }),
    render: viewText,
  },
  {
    name: "view scroll",
    runs: "window",
    summary: "Scroll the view: to a line, a heading, the top or bottom, or a page",
    args: [{ name: "WHERE", summary: "top, bottom, page-up, page-down, a line number of the file, or a heading's text (a leading # is dropped, so #top is a heading called top).", many: true }],
    options: { project: PROJECT_OPTION, side: SIDE_OPTION },
    details: [
      "A line or heading is the same jump as a link or open FILE:LINE: it goes to the middle of the view and is marked for a moment. On the active side, Back returns from it.",
      "With the sides scrolling together (side together on), the other side follows.",
      "It answers once the scroll has ended (at most 2 seconds).",
    ],
    output: "The side afterwards, as view show prints it. --json: the same fields.",
    errors: [NO_PROJECT, NOT_OPEN, "The file has no heading with that text: it says how to list them.", "--side with one side, or with the other side hidden for lack of room."],
    examples: ["filemark view scroll 120", "filemark view scroll Usage", "filemark view scroll bottom --side", "filemark view scroll page-down --json"],
    request: (typed) => ({ cmd: "view.scroll", project: toProject(option(typed, "project")), ...sideOption(typed), to: scrollTarget(typed.args) }),
    render: viewText,
  },
  {
    name: "view set",
    runs: "window",
    summary: "Change what the window shows, and wait until it does",
    args: [
      { name: "NAME", summary: `One of: ${Object.keys(VIEW_VALUES).join(", ")}.` },
      { name: "VALUE", summary: "mode: rendered, raw or github. folders: expanded or collapsed. zoom: a percent such as 120. sidebar-width: points, such as 300. The others: on or off." },
    ],
    options: { project: PROJECT_OPTION },
    details: [
      "mode is the view of the shown file on the active side. Each file keeps its own, also after a restart, and the others stay as they are.",
      "bars off is the window's \"Hide all bars\". breadcrumbs is the line above the document (folder, file, heading); it is the same for every window. history is the revision history panel; it needs revisions on for the shown file.",
      "folders opens or closes every folder of the sidebar; for one folder: folder expand, folder collapse. starred-list and recent-list are the two lists above them.",
      "full-screen is the Mac's full screen. It can't change while Filemark runs hidden.",
    ],
    output: "The window afterwards, as view show prints it. --json: the same fields.",
    errors: ["NAME or VALUE is not one it knows: it says what is allowed.", "mode while no document is shown: it says to open one first.", NO_PROJECT, NOT_OPEN],
    examples: ["filemark view set mode raw", "filemark view set zoom 120", "filemark view set sidebar off --project site"],
    request(typed) {
      const { name, value } = viewSetting(typed.args[0]!, typed.args[1]!);
      return { cmd: "view.set", project: toProject(option(typed, "project")), name, value };
    },
    render: viewText,
  },
  {
    name: "settings list",
    runs: "reads",
    summary: "List every setting of the Settings page and the theme menu, with its value",
    details: [
      "Works with no window open. Settings that only matter in a web browser (site rules) are left out, as on the app's Settings page.",
      PROJECT_OWN,
    ],
    output: "Name, value and what it allows. --json: [{name, summary, type (choice, number, on-off or key), choices, min, max, step, default, value, valueText and defaultText (a key as you read and type it, such as ⌥⌘R or ]; value keeps the stored form, such as Mod+Alt+KeyR), clashes, menuClash (the Mac menu item on the same key), sameKey (every key on the same key that Settings can't change: [{title, command, place, menu}], place says where a key of one place works)}]; with --project, the values a project can keep have own: true or false.",
    examples: ["filemark settings list", "filemark settings list --json", "filemark settings list --project site"],
    options: { project: SETTINGS_PROJECT },
    request: (typed) => ({ cmd: "settings.list", ...projectOf(typed) }),
    render: (list: SettingInfo[]) => columns(list.map((s) => [s.name, `${valueOf(s)}${s.own ? " (this project)" : ""}`, allowed(s)])),
  },
  {
    name: "settings get",
    runs: "reads",
    summary: "Show one setting: its value, what it allows and its default",
    args: [{ name: "NAME", summary: "Its dotted name from settings list, such as theme.mode or json.indent." }],
    output: "Value, what it does, allowed values and default. --json: the setting, as settings list gives it.",
    errors: ["No setting has that name: it suggests the nearest ones."],
    examples: ["filemark settings get theme.mode", "filemark settings get shortcuts.toggle-sidebar --json"],
    options: { project: SETTINGS_PROJECT },
    request: (typed) => ({ cmd: "settings.get", name: typed.args[0]!, ...projectOf(typed) }),
    render: settingText,
  },
  {
    name: "settings set",
    runs: "starts",
    summary: "Change a setting; open windows follow at once",
    args: [
      { name: "NAME", summary: "Its dotted name from settings list." },
      { name: "VALUE", summary: "One of its allowed values. Shortcuts take a key such as cmd+k, shift+f, option+cmd+j, ⌥⌘J or ], or off to turn one off. github.accounts and github.hosts take a list with commas between, or none." },
    ],
    options: { project: { value: "PROJECT", summary: `Only this project gets the value. Works for ${OWN_NAMES}.` } },
    details: [
      "Works with no window open.",
      "The value is written to settings.jsonc (settings path); its comments and other lines stay as they are. Without --project, a value back at its default is taken out of the file.",
      "A shortcut can share its key with another one, as on the Settings page; it says so. In --json, clashes names the other shortcuts you can change on that key, and sameKey lists the keys on it you can't change: fixed keys, menu keys, and keys that work only in one place (place says where).",
      PROJECT_OWN,
    ],
    output: "The setting afterwards, as settings get prints it. --json: the same.",
    errors: ["No setting has that name.", "The value is not allowed: it lists what is.", "--project with a setting every project shares.", "settings.jsonc has a mistake: nothing is written; it says the line and why (settings check)."],
    examples: ["filemark settings set theme.mode dark", "filemark settings set json.indent 4", "filemark settings set shortcuts.toggle-sidebar cmd+b", "filemark settings set formats.csv off", "filemark settings set theme.text-size 18 --project site"],
    request: (typed) => ({ cmd: "settings.set", name: typed.args[0]!, value: typed.args[1]!, ...projectOf(typed) }),
    render: settingText,
  },
  {
    name: "settings reset",
    runs: "starts",
    summary: "Put one setting, or all of them, back to the default",
    args: [{ name: "NAME", summary: "Its dotted name. Left out: every setting.", optional: true }],
    options: { project: { value: "PROJECT", summary: "The project follows the shared value again, for NAME or (left out) for all its own values." } },
    output: "What changed back. --json: [setting], as settings get gives it.",
    errors: ["No setting has that name.", "--project with a setting every project shares."],
    examples: ["filemark settings reset theme.font", "filemark settings reset", "filemark settings reset --project site"],
    request: (typed) => ({ cmd: "settings.reset", ...(typed.args[0] !== undefined && { name: typed.args[0] }), ...projectOf(typed) }),
    render: (list: SettingInfo[]) => (list.length === 1 ? `${list[0]!.name} is back to ${valueOf(list[0]!)}.` : `${plural(list.length, "setting")} are back to their defaults.`),
  },
  ...settingsFileCommands,
  {
    name: "note list",
    runs: "window",
    summary: "List the review notes on a file",
    args: [FILE_ARG],
    details: [NOTES_KEPT, "This lists the file the window shows, by number."],
    output: "Number, line, section, the quoted text and the note. --json: [{number, line, lineEnd, heading, quote, text}].",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE],
    examples: ["filemark note list docs/PLAN.md", "filemark note list docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "note.list", path: toPath(typed.args[0]!) }),
    render: (notes: NoteInfo[]) => notes.map(noteText).join("\n") || "No notes.",
  },
  {
    name: "note add",
    runs: "window",
    summary: "Add a note to the text at a line",
    args: [{ name: "FILE[:LINE]", summary: "The file, with the line after a colon as open takes it (docs/PLAN.md:12), or give --line." }, { name: "TEXT", summary: "The note.", many: true }],
    options: { line: { value: "N", summary: "The line it is about. The note is put on the paragraph (or list item, table row) that holds the line, quotes it, and shows its first line." } },
    details: [NOTES_KEPT, "The window must show the file, in the rendered view.", "FILE:LINE and --line mean the same; give one of them."],
    output: "The new note. --json: {number, line, lineEnd, heading, quote, text}.",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, "The line has no text (empty, or front matter)."],
    examples: ['filemark note add docs/PLAN.md:12 "Say who owns this step"', "filemark note add notes.md --line 3 Shorter please --json"],
    request(typed) {
      const given = option(typed, "line");
      const { path, line } = splitLine(typed.args[0]!);
      if (line !== undefined && given !== undefined) throw new UsageError(`The line is given twice: as ${typed.args[0]} and with --line ${given}. Give it once.`);
      if (line === undefined && given === undefined) {
        // "note add FILE 5 text": the number was meant as the line.
        const guess = /^\d+$/.test(typed.args[1] ?? "") ? ` Did you mean: filemark note add ${typed.args[0]}:${typed.args[1]} ...` : "";
        throw new UsageError(`Say which line: ${typed.args[0]}:N or --line N.${guess}`);
      }
      return { cmd: "note.add", path, line: line ?? wholeNumber(given!, "--line"), text: noteWords(typed.args.slice(1)) };
    },
    render: (n: NoteInfo) => `Added note ${n.number}:\n${noteText(n)}`,
  },
  {
    name: "note edit",
    runs: "window",
    summary: "Change what a note says",
    args: [FILE_ARG, NOTE_ARG, { name: "TEXT", summary: "The new words.", many: true }],
    details: [NOTES_KEPT],
    output: "The note afterwards. --json: {number, line, lineEnd, heading, quote, text}.",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, "There is no note with that number."],
    examples: ['filemark note edit docs/PLAN.md 2 "Name the owner"', "filemark note edit notes.md 1 Keep it --json"],
    request: (typed) => ({ cmd: "note.edit", path: toPath(typed.args[0]!), note: wholeNumber(typed.args[1]!, "NOTE"), text: noteWords(typed.args.slice(2)) }),
    render: (n: NoteInfo) => `Changed note ${n.number}:\n${noteText(n)}`,
  },
  {
    name: "note remove",
    runs: "window",
    summary: "Remove one note",
    args: [FILE_ARG, NOTE_ARG],
    details: [NOTES_KEPT, "The notes after it move up one number."],
    output: "The removed note. --json: {number, line, lineEnd, heading, quote, text}.",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, "There is no note with that number."],
    examples: ["filemark note remove docs/PLAN.md 2", "filemark note remove notes.md 1 --json"],
    request: (typed) => ({ cmd: "note.remove", path: toPath(typed.args[0]!), note: wholeNumber(typed.args[1]!, "NOTE") }),
    render: (n: NoteInfo) => `Removed note ${n.number}.`,
  },
  {
    name: "note clear",
    runs: "window",
    summary: "Remove every note on a file",
    args: [FILE_ARG],
    details: [NOTES_KEPT],
    output: "How many were removed. --json: {removed}.",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE],
    examples: ["filemark note clear docs/PLAN.md", "filemark note clear notes.md --json"],
    request: (typed) => ({ cmd: "note.clear", path: toPath(typed.args[0]!) }),
    render: (r: { removed: number }) => `Removed ${plural(r.removed, "note")}.`,
  },
  {
    name: "note export",
    runs: "window",
    summary: "Print the notes as the text the window's Copy all gives",
    args: [FILE_ARG],
    details: [NOTES_KEPT],
    output: "The text, ready to paste. --json: {text} (empty when there are no notes).",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE],
    examples: ["filemark note export docs/PLAN.md", "filemark note export docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "note.export", path: toPath(typed.args[0]!) }),
    render: (r: { text: string }) => r.text || "No notes.",
  },
  {
    name: "fold list",
    runs: "window",
    summary: "List the sections of a file that can be folded",
    args: [FILE_ARG],
    details: [FOLDS_KEPT, "A section is a heading and what follows it, up to the next heading of the same or a higher level."],
    output: "Number, folded or open, and the heading. --json: [{number, level, heading, folded}].",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, RAW_VIEW],
    examples: ["filemark fold list docs/PLAN.md", "filemark fold list docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "fold.list", path: toPath(typed.args[0]!) }),
    render: foldText,
  },
  {
    name: "fold close",
    runs: "window",
    summary: "Fold sections of a file, as the arrow beside a heading does",
    args: [FILE_ARG, SECTION_ARG],
    details: [FOLDS_KEPT],
    output: "Every section afterwards. --json: [{number, level, heading, folded}].",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, RAW_VIEW, NO_SECTION],
    examples: ['filemark fold close docs/PLAN.md "Open questions"', "filemark fold close docs/PLAN.md 2 3", "filemark fold close docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "fold.close", path: toPath(typed.args[0]!), sections: typed.args.slice(1) }),
    render: foldText,
  },
  {
    name: "fold open",
    runs: "window",
    summary: "Unfold sections of a file",
    args: [FILE_ARG, SECTION_ARG],
    details: [FOLDS_KEPT],
    output: "Every section afterwards. --json: [{number, level, heading, folded}].",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, RAW_VIEW, NO_SECTION],
    examples: ['filemark fold open docs/PLAN.md "Open questions"', "filemark fold open docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "fold.open", path: toPath(typed.args[0]!), sections: typed.args.slice(1) }),
    render: foldText,
  },
  {
    name: "revision on",
    runs: "starts",
    summary: "Keep revisions of a file; saves one of it as it is now",
    args: [FILE_ARG],
    details: ["Works with the window closed. A window that shows the file follows at once.", "While revisions are on, the window saves one each time the file changes while it shows the file; the last 5 are kept."],
    output: "Whether revisions are on, and how many are kept. --json: {path, tracked, revisions: [{number, savedAt, lines}]}.",
    errors: [NO_FILE],
    examples: ["filemark revision on docs/PLAN.md", "filemark revision on docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "revision.on", path: toPath(typed.args[0]!) }),
    render: statusText,
  },
  {
    name: "revision off",
    runs: "starts",
    summary: "Stop keeping revisions of a file; the saved ones stay",
    args: [FILE_ARG],
    output: "As revision on. --json: the same fields.",
    errors: [NO_FILE],
    examples: ["filemark revision off docs/PLAN.md", "filemark revision off docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "revision.off", path: toPath(typed.args[0]!) }),
    render: statusText,
  },
  {
    name: "revision save",
    runs: "starts",
    summary: "Save a revision of the file as it is now, even when nothing changed",
    args: [FILE_ARG],
    output: "As revision on, with the number saved. --json: {path, tracked, revisions, saved}.",
    errors: [NO_FILE, "Revisions are off for the file."],
    examples: ["filemark revision save docs/PLAN.md", "filemark revision save docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "revision.save", path: toPath(typed.args[0]!) }),
    render: (r: RevisionStatus) => `Saved revision ${r.saved}. ${statusText(r)}`,
  },
  {
    name: "revision list",
    runs: "reads",
    summary: "List the saved revisions of a file, oldest first",
    args: [FILE_ARG],
    output: "Number (#1 is the oldest, as in the history panel), when it was saved, and its length. --json: {path, tracked, revisions: [{number, savedAt, lines}]}.",
    errors: [NO_FILE],
    examples: ["filemark revision list docs/PLAN.md", "filemark revision list docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "revision.list", path: toPath(typed.args[0]!) }),
    render: revisionList,
  },
  {
    name: "revision show",
    runs: "reads",
    summary: "Print the text of a saved revision",
    args: [FILE_ARG, REVISION_ARG],
    output: "The text as it was. --json: {path, revision, text}.",
    errors: [NO_FILE, "There is no revision with that number."],
    examples: ["filemark revision show docs/PLAN.md 3", "filemark revision show docs/PLAN.md 3 --json"],
    request: (typed) => ({ cmd: "revision.show", path: toPath(typed.args[0]!), revision: typed.args[1]! }),
    render: (r: { text: string }) => r.text,
  },
  {
    name: "revision diff",
    runs: "reads",
    summary: "Print what changed between two revisions, as a plain unified diff",
    args: [
      FILE_ARG,
      { name: "FROM", summary: 'A revision number, or "current". Left out: what the window compares first (the newest change).', optional: true },
      { name: "TO", summary: 'A revision number, or "current" (the default when FROM is given).', optional: true },
    ],
    output: "A unified diff (empty when nothing changed). --json: {path, from, to, diff}.",
    errors: [NO_FILE, "There is no revision with that number.", "There are not two versions to compare yet."],
    examples: ["filemark revision diff docs/PLAN.md", "filemark revision diff docs/PLAN.md 2 current", "filemark revision diff docs/PLAN.md 1 3 --json"],
    request: (typed) => ({
      cmd: "revision.diff",
      path: toPath(typed.args[0]!),
      ...(typed.args[1] !== undefined && { from: typed.args[1] }),
      ...(typed.args[2] !== undefined && { to: typed.args[2] }),
    }),
    render: (r: { from: string; to: string; diff: string }) => r.diff.trim() || `No changes between ${r.from} and ${r.to}.`,
  },
  {
    name: "revision view",
    runs: "window",
    summary: "Show a saved revision in the window, in place of the text",
    args: [FILE_ARG, REVISION_NUMBER],
    details: ["The window must show the file. Go back to the text: filemark revision restore-view FILE"],
    output: "Which revision is shown. --json: {path, revision}.",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE, "There is no revision with that number."],
    examples: ["filemark revision view docs/PLAN.md 2", "filemark revision view docs/PLAN.md 2 --json"],
    request: (typed) => ({ cmd: "revision.view", path: toPath(typed.args[0]!), revision: typed.args[1]! }),
    render: (r: { path: string; revision: number }) => `The window shows revision ${r.revision} of ${short(r.path)}.`,
  },
  {
    name: "revision restore-view",
    runs: "window",
    summary: "Show the file's current text again after revision view",
    args: [FILE_ARG],
    output: "Done. --json: {path, revision: null}.",
    errors: [NO_FILE, NOT_OPEN, SHOWN_FILE],
    examples: ["filemark revision restore-view docs/PLAN.md", "filemark revision restore-view docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "revision.restore-view", path: toPath(typed.args[0]!) }),
    render: (r: { path: string }) => `The window shows the current text of ${short(r.path)}.`,
  },
  {
    name: "revision remove",
    runs: "starts",
    summary: "Delete one saved revision",
    args: [FILE_ARG, REVISION_NUMBER],
    details: ["The revisions after it move up one number, as in the history panel."],
    output: "As revision list. --json: {path, tracked, revisions, removed}.",
    errors: [NO_FILE, "There is no revision with that number."],
    examples: ["filemark revision remove docs/PLAN.md 2", "filemark revision remove docs/PLAN.md 2 --json"],
    request: (typed) => ({ cmd: "revision.remove", path: toPath(typed.args[0]!), revision: typed.args[1]! }),
    render: (r: RevisionStatus) => `Removed revision ${r.removed}. ${statusText(r)}`,
  },
  {
    name: "revision clear",
    runs: "starts",
    summary: "Delete every saved revision; when revisions are on, start again from the text now",
    args: [FILE_ARG],
    output: "As revision list. --json: {path, tracked, revisions}.",
    errors: [NO_FILE],
    examples: ["filemark revision clear docs/PLAN.md", "filemark revision clear docs/PLAN.md --json"],
    request: (typed) => ({ cmd: "revision.clear", path: toPath(typed.args[0]!) }),
    render: statusText,
  },
  {
    name: "tasks",
    runs: "reads",
    summary: "List the tasks in the project's documents, with the task panel's filter words",
    args: [PROJECT_ARG],
    options: {
      file: { value: "FILE", summary: "Only the tasks of this file. Then PROJECT can be left out." },
      filter: { value: "EXPR", summary: "As in the task panel: is:open, is:overdue, is:today, owner=alice, priority<=p1, tag=area/work, joined with AND, OR, NOT. A word it does not know is an error." },
      sort: { value: "S", summary: `Keys with :asc or :desc, such as due:asc,priority:asc. Default: priority, then due date, then text, as in the panel. Keys: ${SORT_KEYS.join(", ")}.` },
    },
    details: [
      `Works with the window closed. Reads Markdown files (md, mdx, markdown) the Settings page has on, up to ${MAX_READ_TEXT}, as the panel does. A larger file is named in a note (on stderr, and as notes in --json) and the exit code stays 0; with --file it is an error, not_supported, with exit code 1.`,
      "To finish a task, change [ ] to [x] in the file, at the path and line printed here; there is no command for it, any editor will do. Other marks: [/] in progress, [!] blocked, [?] question, [-] cancelled. Clicking the box in the window is only a mark Filemark keeps for the user: the file and this list stay as they are.",
      `Labels go at the end of a task line, after the last plain word: - [ ] Write the intro @alice !p1 ~2026-12-20 &2h. Reading starts at the end and stops at the first word that is no label, so a label before such a word stays in the text. A word Filemark does not know, such as est:3h, stays in the text too, and labels written the way of other tools, such as due:2026-12-20, are listed under problems with the right way. Every label, how to write it, and a filter that finds it: ${taskLabelLines().join(". ")}.`,
      "Priorities run from p0, the highest, to p3, the lowest. In a file !high is p0, !med is p1 and !low is p2; !p0 to !p3 work too. A filter takes p0 to p3 only: priority<=p1 is everything marked !high or !med.",
      `Filter words: is:${FILTER_WORDS.is.join(", ")}. has: and missing: with ${FILTER_WORDS.has.join(", ")}. Fields, with = != < <= > >=, in (a, b) or not in (a, b): ${FILTER_WORDS.fields.join(", ")}. status is ${FILTER_WORDS.status.join(", ")}. A date is 2026-05-01, today, tomorrow, eow, eom, or days from now: due<=+3d. A task with several owners or tags fits owner=alice when alice is one of them, and owner!=alice when alice is not. Words with spaces go in quotes: text:\"two words\". Also contains:WORD, mentions:NAME, linked:pr and after:TASK-ID.`,
      "The panel's tabs as filters: open is:open, today is:today, week \"is:today OR is:tomorrow OR is:upcoming\", overdue is:overdue, blocked is:blocked.",
    ],
    output: "path:line  [ ] text  (priority, due, owners, estimate), then a line for each problem. --json: [{path, line, status, text, priority, due, owners, tags, project, id, estimate, start, percent, cost, area, goal, recurrence, created, completed, after, related, problems}]; problems are labels written a way Filemark does not read, each with the right way.",
    errors: [NO_PROJECT, NO_FILE, "The filter or sort can't be read, or has a word that is not known: it lists the ones that are."],
    examples: ["filemark tasks", "filemark tasks site --filter is:overdue", "filemark tasks --file docs/PLAN.md --json", 'filemark tasks --filter "owner=alice AND is:open" --sort due:asc'],
    request(typed) {
      const file = option(typed, "file");
      const filter = option(typed, "filter");
      const sort = option(typed, "sort");
      return {
        cmd: "tasks",
        ...(file === undefined || typed.args[0] !== undefined ? { project: toProject(typed.args[0]) } : {}),
        ...(file !== undefined && { file: toPath(file) }),
        ...(filter !== undefined && { filter }),
        ...(sort !== undefined && { sort }),
      };
    },
    render: (tasks: FoundTask[]) => tasks.map(taskText).join("\n") || "No tasks.",
  },
];

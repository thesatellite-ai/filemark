import { homedir } from "node:os";
import type { Settings } from "../../../../chrome-ext/src/app/settings";
import { readSettingsFile } from "../../main/settingsFile";
import { stateHome } from "../../shared/paths";
import { FEATURE_AREAS, FEATURES, type Feature } from "../../shared/features";
import { COMMAND_TABLE, placeKeys, shortcutList, userKeys, type ShortcutListRow } from "../../shared/features/keys";
import { keyOrText } from "../../shared/features/search";
import { GUIDE_NAMES, isGuide } from "../../shared/guideNames";
import { findGuides, guideOf, type AppGuide } from "../../shared/guides";
import { didYouMean } from "../../shared/nearest";
import { CommandFailed } from "../args";
import type { CommandSpec, Typed } from "../spec";

/** The user's settings as settings.jsonc has them; the defaults when there are none. */
const savedSettings = (): Settings => readSettingsFile(stateHome(process.env, homedir())).stored.settings;

interface KeyInfo {
  keys: string[];
  /** The key is not the default one: it was changed in Settings. */
  changed: boolean;
  /** Turned off in Settings. */
  off: boolean;
}

interface CommandInfo extends KeyInfo {
  id: string;
  title: string;
}

interface FeatureInfo {
  id: string;
  area: string;
  title: string;
  text: string;
  guide: string;
  mouse: string | null;
  commands: CommandInfo[];
  keys: { keys: string; does: string }[];
  settings: string[];
  cli: string[];
  tryIt: string | null;
  since: string | null;
}

/** "quick open" for Go to file: what the palette knows it by. */
const wordsOf = (id: string): string[] => COMMAND_TABLE.find((r) => r.id === id)?.words ?? [];

function commandInfo(id: string, settings: Settings): CommandInfo {
  const row = COMMAND_TABLE.find((r) => r.id === id);
  if (!row) return { id, title: id, keys: [], changed: false, off: false };
  return { id, title: row.title, ...userKeys(row, settings) };
}

function featureInfo(f: Feature, settings: Settings): FeatureInfo {
  return {
    id: f.id,
    area: f.area,
    title: f.title,
    text: f.text,
    guide: f.guide,
    mouse: f.mouse ?? null,
    commands: (f.commands ?? []).map((id) => commandInfo(id, settings)),
    keys: (f.keys ?? []).map((k) => ({ keys: placeKeys(k.keys), does: k.does })),
    settings: f.settings ?? [],
    cli: f.cli ?? [],
    tryIt: f.tryIt ?? null,
    since: f.since ?? null,
  };
}

const searchedText = (typed: Typed): string => typed.args.join(" ");

function findFeatures(typed: Typed): FeatureInfo[] {
  const settings = savedSettings();
  const matches = keyOrText(searchedText(typed), undefined, shortcutList(settings).flatMap((r) => r.keys));
  return FEATURES.map((f) => featureInfo(f, settings)).filter((f) =>
    matches(
      [f.area, f.title, f.text, f.mouse ?? "", ...(FEATURES.find((x) => x.id === f.id)!.words ?? []), ...f.commands.flatMap((c) => [c.id, c.title, ...wordsOf(c.id)]), ...f.keys.map((k) => k.does), ...f.settings, ...f.cli],
      [...f.commands.flatMap((c) => c.keys), ...f.keys.map((k) => k.keys)],
    ),
  );
}

function findShortcuts(typed: Typed): ShortcutListRow[] {
  const order = (area: string): number => {
    const at = (FEATURE_AREAS as readonly string[]).indexOf(area);
    return at < 0 ? FEATURE_AREAS.length : at;
  };
  const list = shortcutList(savedSettings());
  const matches = keyOrText(searchedText(typed), undefined, list.flatMap((r) => r.keys));
  return list
    .filter((r) => matches([r.area, r.title, r.command ?? "", r.setting ?? "", ...r.words], r.keys))
    .sort((a, b) => order(a.area) - order(b.area));
}

const note = (k: KeyInfo): string => (k.off ? "(turned off in Settings)" : k.changed ? "(changed in Settings)" : "");
const keysText = (k: KeyInfo): string => (k.off && k.keys.length === 0 ? "off" : k.keys.join(" "));

/** One line per key, by area, then how to change one. Every row of --json is a line here. */
export function shortcutText(list: ShortcutListRow[]): string {
  const rows = byArea(list, (s) => [`  ${keysText(s).padEnd(10)}  ${s.title}${note(s) && `  ${note(s)}`}${s.setting ? `  [${s.setting}]` : ""}`]);
  const change = list.some((s) => s.changeable)
    ? "Keys with a [setting] can be changed: filemark settings set NAME KEY. The others are fixed."
    : "These keys are fixed: they can't be changed.";
  return `${rows}\n\n${change}`;
}

/** Rows under a heading for each area, in the order the areas come. */
function byArea<T extends { area: string }>(items: T[], lines: (item: T) => string[]): string {
  const areas = [...new Set(items.map((i) => i.area))];
  return areas.map((area) => [area, ...items.filter((i) => i.area === area).flatMap(lines)].join("\n")).join("\n\n");
}

function featureLines(f: FeatureInfo): string[] {
  const keyed = f.commands.filter((c) => c.keys.length > 0);
  const lines = [
    `  ${f.title}${f.since ? `  (new in ${f.since})` : ""}`,
    `    ${f.text}`,
    f.mouse && `    Mouse: ${f.mouse}`,
    keyed.length > 0 && `    Keys: ${keyed.map((c) => `${c.keys[0]} ${c.title.replace(/…$/, "")}${c.changed ? " (changed)" : ""}`).join(", ")}`,
    f.keys.length > 0 && `    Keys here: ${f.keys.map((k) => `${k.keys} ${k.does}`).join(", ")}`,
    f.commands.length > 0 && `    Palette: ${f.commands.map((c) => c.id).join(", ")}  (filemark run ID)`,
    f.cli.length > 0 && `    Command line: ${f.cli.map((c) => `filemark ${c}`).join(", ")}`,
    f.settings.length > 0 && `    Settings: ${f.settings.join(", ")}`,
    `    Guide: filemark guide show ${f.guide}`,
  ];
  return [...lines.filter((l): l is string => typeof l === "string"), ""];
}

const TEXT_ARG = { name: "TEXT", summary: "Words or keys to look for, such as group, lock or ⌘P. Left out: all.", optional: true, many: true } as const;

interface GuideRow {
  name: string;
  title: string;
  summary: string;
  /** The parts of the guide that fit what was typed; all of them when nothing was. */
  headings: { heading: string; title: string }[];
}

const guideRows = (typed: Typed): GuideRow[] =>
  findGuides(keyOrText(searchedText(typed), undefined, [])).map(({ guide, sections }) => ({
    name: guide.name,
    title: guide.title,
    summary: guide.summary,
    headings: sections.map((s) => ({ heading: s.slug, title: s.title })),
  }));

/** A guide, or the part of it under one heading: "github#add-from-a-link". */
function readGuide(typed: Typed): Pick<AppGuide, "name" | "title" | "body"> & { heading: string | null } {
  const [name = "", heading] = typed.args[0]!.split("#");
  if (!isGuide(name)) throw new CommandFailed("not_found", `No guide "${name}".${didYouMean(name, GUIDE_NAMES)} There are: ${GUIDE_NAMES.join(", ")}.`);
  const guide = guideOf(name);
  if (!heading) return { name, heading: null, title: guide.title, body: guide.body };
  const part = guide.sections.find((s) => s.slug === heading);
  if (!part) {
    const slugs = guide.sections.map((s) => s.slug);
    throw new CommandFailed("not_found", `The guide "${name}" has no heading "${heading}".${didYouMean(heading, slugs)} There are: ${slugs.join(", ")}.`);
  }
  return { name, heading, title: part.title, body: `## ${part.title}\n\n${part.text}` };
}

/** The how-to guides, `features` and `shortcuts`: the Help page's lists, without the app. */
export const helpCommands: CommandSpec[] = [
  {
    name: "guide list",
    runs: "reads",
    summary: "List the how-to guides, or the ones about something",
    args: [TEXT_ARG],
    details: ["The guides of the app's Help page. They are part of this command: the app does not need to run, and no internet is needed.", "Guides written for agents are apart: filemark skills list."],
    output: "Each guide with its headings; with TEXT, the headings that fit. --json: [{name, title, summary, headings: [{heading, title}]}].",
    examples: ["filemark guide list", "filemark guide list github", "filemark guide list lock --json"],
    local: guideRows,
    render: (list: GuideRow[]) =>
      list.length === 0
        ? "No guide fits that. See all: filemark guide list"
        : [...list.flatMap((g) => [`${g.name}  ${g.title}`, ...g.headings.map((h) => `  #${h.heading}`), ""]), "Read one: filemark guide show NAME   One part: filemark guide show NAME#HEADING"].join("\n"),
  },
  {
    name: "guide show",
    runs: "reads",
    summary: "Print a how-to guide, or one part of it",
    args: [{ name: "NAME", summary: "A guide from filemark guide list, such as github. With #HEADING only that part." }],
    details: ["To show it in the app: filemark window help NAME."],
    output: "The guide as markdown. --json: {name, heading, title, body}; heading is null for the whole guide, body is the markdown.",
    errors: ["No such guide or heading: it lists the ones there are."],
    examples: ["filemark guide show getting-started", "filemark guide show github#add-from-a-link", "filemark guide show links --json"],
    local: readGuide,
    render: (guide: { body: string }) => guide.body,
  },
  {
    name: "features",
    runs: "reads",
    summary: "List every feature of the app, and how to use it by mouse, key and command line",
    args: [TEXT_ARG],
    details: [
      "The same list as the app's Help page. The app does not need to run; keys you changed in Settings are read from the saved settings.",
      "A word with ⌘ ⌥ ⇧ or ⌃ is a key and must match a key exactly.",
    ],
    output:
      "The features by area, each with what it is for, the mouse, keys, palette ids, commands and settings. --json: [{id, area, title, text, guide, mouse, commands: [{id, title, keys, changed, off}], keys: [{keys, does}], settings, cli, tryIt, since}].",
    examples: ["filemark features", "filemark features group", "filemark features ⌘P", "filemark features note --json"],
    local: findFeatures,
    render: (list: FeatureInfo[]) => (list.length === 0 ? "No feature fits that. See all: filemark features" : byArea(list, featureLines).trimEnd()),
  },
  {
    name: "shortcuts",
    runs: "reads",
    summary: "List every keyboard shortcut, with the keys you changed in Settings",
    args: [TEXT_ARG],
    details: [
      "The app does not need to run; keys you changed in Settings are read from the saved settings.",
      "Keys without ⌘ work while you are not typing in a field. Keys of one place work only there (the palette, a table).",
      "Only some keys can be changed: the ones with a setting name in [ ]. Change one: filemark settings set shortcuts.NAME KEY. The others are fixed.",
    ],
    output:
      "Key and what it does, by area, with [the setting] that changes it. --json: [{area, keys, title, command, feature, words, changed, off, setting, changeable, place}]; words are other names it is found by; command is the palette id, null for a key of one place; setting is null and changeable false for a fixed key; place is where a key of one place works, else null.",
    examples: ["filemark shortcuts", "filemark shortcuts tab", "filemark shortcuts ⌘W", "filemark shortcuts --json"],
    local: findShortcuts,
    render: (list: ShortcutListRow[]) => (list.length === 0 ? "No shortcut fits that. See all: filemark shortcuts" : shortcutText(list)),
  },
];

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Settings } from "../../../../chrome-ext/src/app/settings";
import { readStored } from "../../main/settings";
import { stateHome } from "../../shared/paths";
import { FEATURE_AREAS, FEATURES, type Feature } from "../../shared/features";
import { COMMAND_TABLE, placeKeys, shortcutList, userKeys, type ShortcutListRow } from "../../shared/features/keys";
import { keyOrText } from "../../shared/features/search";
import type { CommandSpec, Typed } from "../spec";

/** The user's settings as the app saved them; the defaults when there are none. */
function savedSettings(): Settings {
  const file = join(stateHome(process.env, homedir()), "storage", "global.json");
  let shelf: Record<string, unknown> = {};
  try {
    shelf = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    /* not saved yet, or unreadable: the app would start from the defaults too */
  }
  return readStored(shelf).settings;
}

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
  mouse: string | null;
  commands: CommandInfo[];
  keys: { keys: string; does: string }[];
  settings: string[];
  cli: string[];
  tryIt: string | null;
  since: string | null;
}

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
      [f.area, f.title, f.text, f.mouse ?? "", ...(FEATURES.find((x) => x.id === f.id)!.words ?? []), ...f.commands.flatMap((c) => [c.id, c.title]), ...f.keys.map((k) => k.does), ...f.settings, ...f.cli],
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
    .filter((r) => matches([r.area, r.title, r.command ?? "", r.setting ?? ""], r.keys))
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
  ];
  return [...lines.filter((l): l is string => typeof l === "string"), ""];
}

const TEXT_ARG = { name: "TEXT", summary: "Words or keys to look for, such as group, lock or ⌘P. Left out: all.", optional: true, many: true } as const;

/** `features` and `shortcuts`: the Help page's lists, without the app. */
export const helpCommands: CommandSpec[] = [
  {
    name: "features",
    summary: "List every feature of the app, and how to use it by mouse, key and command line",
    args: [TEXT_ARG],
    details: [
      "The same list as the app's Help page. The app does not need to run; keys you changed in Settings are read from the saved settings.",
      "A word with ⌘ ⌥ ⇧ or ⌃ is a key and must match a key exactly.",
    ],
    output:
      "The features by area, each with what it is for, the mouse, keys, palette ids, commands and settings. --json: [{id, area, title, text, mouse, commands: [{id, title, keys, changed, off}], keys: [{keys, does}], settings, cli, tryIt, since}].",
    examples: ["filemark features", "filemark features group", "filemark features ⌘P", "filemark features note --json"],
    local: findFeatures,
    render: (list: FeatureInfo[]) => (list.length === 0 ? "No feature fits that. See all: filemark features" : byArea(list, featureLines).trimEnd()),
  },
  {
    name: "shortcuts",
    summary: "List every keyboard shortcut, with the keys you changed in Settings",
    args: [TEXT_ARG],
    details: [
      "The app does not need to run; keys you changed in Settings are read from the saved settings.",
      "Keys without ⌘ work while you are not typing in a field. Keys of one place work only there (the palette, a table).",
      "Only some keys can be changed: the ones with a setting name in [ ]. Change one: filemark settings set shortcuts.NAME KEY. The others are fixed.",
    ],
    output:
      "Key and what it does, by area, with [the setting] that changes it. --json: [{area, keys, title, command, feature, changed, off, setting, changeable, place}]; command is the palette id, null for a key of one place; setting is null and changeable false for a fixed key; place is where a key of one place works, else null.",
    examples: ["filemark shortcuts", "filemark shortcuts tab", "filemark shortcuts ⌘W", "filemark shortcuts --json"],
    local: findShortcuts,
    render: (list: ShortcutListRow[]) => (list.length === 0 ? "No shortcut fits that. See all: filemark shortcuts" : shortcutText(list)),
  },
];

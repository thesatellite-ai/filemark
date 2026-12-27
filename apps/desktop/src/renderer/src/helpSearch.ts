import { isShortcutEnabled, useSettings } from "@/app/settings";
import type { CommandData } from "../../cli/help";
import { FEATURES, type Feature } from "../../shared/features";
import { prettyKey } from "../../shared/features/keys";
import type { Matches } from "../../shared/features/search";
import { allCommands, commandById, titleOf, type Command } from "./commands";
import { keyLabel, keysOf } from "./keys";
import type { HelpTopic } from "./windowState";

/**
 * What the Help page finds, apart from how it looks, so the order of the
 * results can be tested.
 */

/** "tips" is an old name of features; it has no section of its own. */
export type Section = Exclude<HelpTopic, "tips">;

/** The sections in the order the full page shows them. */
export const TOPICS: { id: Section; title: string }[] = [
  { id: "guides", title: "Guides" },
  { id: "features", title: "Features" },
  { id: "shortcuts", title: "Shortcuts" },
  { id: "cli", title: "Command line" },
  { id: "markdown", title: "Writing documents" },
  { id: "new", title: "What is new" },
  { id: "about", title: "About" },
];

/** While searching: features first, then the guides, the keys and the terminal. */
export const SEARCH_TOPICS: typeof TOPICS = (["features", "guides"] as Section[]).flatMap((id) => TOPICS.filter((t) => t.id === id)).concat(TOPICS.filter((t) => t.id !== "features" && t.id !== "guides"));

/** A command's keys as shown now, and whether Settings changed or turned them off. */
export interface ShownKeys {
  keys: string[];
  changed: boolean;
  off: boolean;
}

export function shownKeys(command: Command): ShownKeys {
  const { settings } = useSettings.getState();
  const keys = keysOf(command);
  if (!command.shortcut) return { keys, changed: false, off: false };
  return { keys, changed: settings.shortcutBindings[command.shortcut] !== undefined, off: !isShortcutEnabled(settings, command.shortcut) };
}

/** "Mod+KeyG or F4" with the letters of the user's keyboard. */
export const placeKeys = (keys: string): string[] =>
  keys
    .split(" ")
    .filter((part) => part !== "or" && part !== "then")
    .map((code) => prettyKey(code, keyLabel));

/** A feature's palette commands that exist, so a feature being written can't break the page. */
export const commandsOf = (feature: Feature): Command[] => (feature.commands ?? []).flatMap((id) => commandById(id) ?? []);

/** The names and keys of what a feature does: its commands and its own keys. */
function doings(feature: Feature): { texts: string[]; keys: string[] } {
  const commands = commandsOf(feature);
  return {
    texts: [...commands.map(titleOf), ...(feature.keys ?? []).map((k) => k.does)],
    keys: [...commands.flatMap((c) => keysOf(c)), ...(feature.keys ?? []).flatMap((k) => placeKeys(k.keys))],
  };
}

/** How well a feature fits: 3 by its title, 2 by what it does, 1 anywhere else, 0 not at all. */
export function featureScore(feature: Feature, matches: Matches): number {
  const commands = commandsOf(feature);
  const { texts, keys } = doings(feature);
  const everything = [
    feature.area,
    feature.title,
    feature.text,
    feature.mouse,
    ...(feature.words ?? []),
    ...commands.flatMap((c) => [c.id, ...(c.keywords ?? [])]),
    ...texts,
    ...(feature.settings ?? []),
    ...(feature.cli ?? []).map((c) => `filemark ${c}`),
  ];
  if (!matches(everything, keys)) return 0;
  if (matches([feature.title], keys)) return 3;
  if (matches(texts, keys)) return 2;
  return 1;
}

/** Every typed word is a whole word of one of these texts ("fold" in "Fold sections", not in "folders"). */
function wholeWords(texts: (string | undefined)[], query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  return texts.some((text) => {
    const own = new Set((text ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u));
    return words.every((w) => own.has(w));
  });
}

/**
 * The features that fit, best first; equal ones keep the catalogue's order.
 * With the typed words, a title that has them as whole words comes before one
 * that only starts with them, and a feature's own other words ("split" for
 * side by side) count like what it does.
 */
export function rankedFeatures(matches: Matches, query = ""): Feature[] {
  const score = (feature: Feature): number => {
    const base = featureScore(feature, matches);
    if (base === 0 || !query) return base;
    if (wholeWords([feature.title], query)) return base + 1;
    // Typed exactly as one of its own words ("all projects"): as good as a title.
    const typed = query.trim().toLowerCase().replace(/\s+/g, " ");
    if ((feature.words ?? []).some((w) => w.toLowerCase() === typed)) return Math.max(base, 3);
    if (base === 1 && wholeWords([(feature.words ?? []).join(" ")], query)) return 2;
    return base;
  };
  return FEATURES.map((feature) => ({ feature, score: score(feature) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ feature }) => feature);
}

export interface ShortcutRow extends ShownKeys {
  id: string;
  title: string;
  area: string;
  command?: Command;
}

/** Every key: the palette's, then the ones that work in one place. */
export function shortcutRows(): ShortcutRow[] {
  const areaOf = (id: string): string => FEATURES.find((f) => f.commands?.includes(id))?.area ?? "Other";
  const rows: ShortcutRow[] = allCommands().flatMap((command) => {
    const keys = shownKeys(command);
    if (keys.keys.length === 0 && !keys.off) return [];
    return [{ id: command.id, title: titleOf(command).replace(/…$/, ""), area: areaOf(command.id), command, ...keys }];
  });
  for (const f of FEATURES) {
    for (const k of f.keys ?? []) rows.push({ id: `${f.id}:${k.keys}`, title: `${f.title}: ${k.does}`, area: f.area, keys: placeKeys(k.keys), changed: false, off: false });
  }
  return rows;
}

const shortcutMatches = (row: ShortcutRow, matches: Matches): boolean => matches([row.title, row.area, row.id, ...(row.command?.keywords ?? [])], row.keys);

/** The keys that fit, the ones named by the words first; equal ones keep their order. */
export function rankedShortcuts(matches: Matches): ShortcutRow[] {
  return shortcutRows()
    .filter((row) => shortcutMatches(row, matches))
    .map((row) => ({ row, score: matches([row.title], row.keys) ? 1 : 0 }))
    .sort((a, b) => b.score - a.score)
    .map(({ row }) => row);
}

const commandMatches = (c: CommandData, matches: Matches): boolean =>
  matches(["command line terminal", c.area, c.name, c.usage, c.summary, ...c.details, ...c.examples, ...c.options.map((o) => `--${o.name} ${o.summary}`)]);

/** The terminal commands that fit: the one typed in full, then by name, then by summary; options and notes count too. */
export function rankedCommands(commands: CommandData[], matches: Matches, query: string): CommandData[] {
  const typed = query.trim().toLowerCase();
  return commands
    .filter((c) => commandMatches(c, matches))
    .map((c) => ({ c, score: c.name === typed ? 3 : matches([c.name]) ? 2 : matches([c.summary]) ? 1 : 0 }))
    .sort((a, b) => b.score - a.score)
    .map(({ c }) => c);
}

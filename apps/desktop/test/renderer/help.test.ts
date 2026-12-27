import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { ALL_SHORTCUTS, DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { allCommands as cliCommands } from "../../src/cli/commands";
import { SETTINGS } from "../../src/main/settings";
import { allCommands, titleOf } from "../../src/renderer/src/commands";
import { keysOf, loadKeyLabels } from "../../src/renderer/src/keys";
import { useWindow } from "../../src/renderer/src/windowState";
import { FEATURE_AREAS, FEATURES, NEXT_VERSION } from "../../src/shared/features";
import { matcher } from "../../src/shared/features/search";
import { featuresSince } from "../../src/renderer/src/whatsNew";
import { rankedCommands, rankedFeatures, rankedShortcuts, SEARCH_TOPICS, shortcutRows, TOPICS } from "../../src/renderer/src/helpSearch";
import { commandData } from "../../src/cli/help";
import type { CommandRow } from "../../src/shared/features/keys";

/**
 * The feature catalogue must know everything the app can do, and point only to
 * things that exist. `UPDATE_HELP=1 pnpm vitest run test/renderer/help.test.ts`
 * writes the command table again after a palette command or key changed.
 */

// jsdom gives import.meta.url an http address, so the path is from the package.
const TABLE = join(process.cwd(), "src/shared/features/commandTable.json");

/** The window's commands as the command line reads them without the app. */
function commandTable(): CommandRow[] {
  return allCommands().map((c) => ({ id: c.id, title: titleOf(c), group: c.group, keys: keysOf(c), ...(c.shortcut && { shortcut: c.shortcut }), ...(c.keywords?.length && { words: c.keywords }) }));
}

const listing = (ids: Iterable<string>): string[] => [...new Set(ids)].sort();
const covered = (pick: (f: (typeof FEATURES)[number]) => string[] | undefined): Set<string> => new Set(FEATURES.flatMap((f) => pick(f) ?? []));

beforeAll(async () => {
  // Titles that depend on the state read as in a project window with nothing open.
  useWindow.setState({ project: { id: "p", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null } });
  useLibrary.setState({ openTabs: [], activeFileId: null });
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  await loadKeyLabels();
});

describe("the feature catalogue", () => {
  it("has the command table of the window as it is now", () => {
    const now = `${JSON.stringify(commandTable(), null, 2)}\n`;
    if (process.env.UPDATE_HELP) writeFileSync(TABLE, now);
    expect(readFileSync(TABLE, "utf8"), "run with UPDATE_HELP=1 to write it again").toBe(now);
  });

  it("has every palette command in a feature", () => {
    const known = covered((f) => f.commands);
    expect(listing(allCommands().map((c) => c.id).filter((id) => !known.has(id)))).toEqual([]);
  });

  it("has every shortcut of Settings in a feature", () => {
    const known = covered((f) => f.commands);
    const bound = (id: string) => allCommands().some((c) => c.shortcut === id && known.has(c.id));
    expect(listing(ALL_SHORTCUTS.map((s) => s.id).filter((id) => !bound(id)))).toEqual([]);
  });

  it("has every setting in a feature", () => {
    const known = covered((f) => f.settings);
    expect(listing(SETTINGS.map((s) => s.name).filter((name) => !known.has(name)))).toEqual([]);
  });

  it("has every command line command in a feature", () => {
    const known = covered((f) => f.cli);
    expect(listing(cliCommands.map((c) => c.name).filter((name) => !known.has(name)))).toEqual([]);
  });

  it("points only to things that exist", () => {
    const commands = new Set(allCommands().map((c) => c.id));
    const settings = new Set(SETTINGS.map((s) => s.name));
    // `help` is no spec of its own: the parser answers it for every command.
    const cli = new Set([...cliCommands.map((c) => c.name), "help"]);
    const wrong = FEATURES.flatMap((f) => [
      ...(f.commands ?? []).filter((id) => !commands.has(id)).map((id) => `${f.id}: palette ${id}`),
      ...(f.settings ?? []).filter((name) => !settings.has(name)).map((name) => `${f.id}: setting ${name}`),
      ...(f.cli ?? []).filter((name) => !cli.has(name)).map((name) => `${f.id}: command line ${name}`),
      ...(f.tryIt && !f.commands?.includes(f.tryIt) ? [`${f.id}: try it ${f.tryIt} is not in its commands`] : []),
      ...(FEATURE_AREAS.includes(f.area) ? [] : [`${f.id}: area ${f.area}`]),
    ]);
    expect(wrong).toEqual([]);
  });

  it("has unique ids, a text for each, and keys written as the settings write them", () => {
    const ids = FEATURES.map((f) => f.id);
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    for (const f of FEATURES) {
      expect(f.id, f.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(f.title.trim(), f.id).not.toBe("");
      expect(f.text.trim(), f.id).not.toBe("");
      for (const { keys } of f.keys ?? []) expect(keys, f.id).toMatch(/^((Ctrl|Alt|Shift|Mod)\+)*([A-Z][A-Za-z0-9]*|Click)( (or|then) ((Ctrl|Alt|Shift|Mod)\+)*([A-Z][A-Za-z0-9]*|Click))*$/);
    }
  });
});

describe("searching the help", () => {
  it("finds words anywhere and keys only exactly", () => {
    const hit = (query: string, pressed?: string) => matcher(query, pressed)(["Tab groups", "Keep sets of tabs"], ["⌃1…⌃9", "⇧⌘P"]);
    expect(hit("tab KEEP")).toBe(true);
    expect(hit("tab lock")).toBe(false);
    expect(hit("⇧⌘P")).toBe(true);
    expect(hit("⌘P")).toBe(false);
    expect(hit("⌃4")).toBe(true);
    expect(hit("", "⌃9")).toBe(true);
    expect(hit("", "R")).toBe(false);
  });
});

describe("what is new", () => {
  it("lists what came after the version seen, up to the one running", () => {
    const since = (version: string) => FEATURES.filter((f) => f.since === version).map((f) => f.id);
    expect(featuresSince("0.1.2", NEXT_VERSION).map((f) => f.id)).toEqual(since(NEXT_VERSION));
    expect(featuresSince(NEXT_VERSION, NEXT_VERSION)).toEqual([]);
    expect(featuresSince("0.1.1", "0.1.2").map((f) => f.id)).toEqual(since("0.1.2"));
    expect(featuresSince("0.0.1", "0.1.0").map((f) => f.id)).toEqual(since("0.1.0"));
  });
});

describe("the order of what the help finds", () => {
  /** The first results of each kind, in the order the page shows them. */
  function found(query: string): { sections: string[]; features: string[]; keys: string[]; commands: string[] } {
    const matches = matcher(query);
    const features = rankedFeatures(matches, query).map((f) => f.id);
    const keys = rankedShortcuts(matches).map((r) => r.title);
    const commands = rankedCommands(cliCommands.map(commandData), matches, query).map((c) => c.name);
    const sections = SEARCH_TOPICS.map((t) => t.id).filter((id) => ({ features, shortcuts: keys, cli: commands })[id as "features"]?.length);
    return { sections, features, keys, commands };
  }

  it("shows the guides on top of the full page; a search shows features first, then guides, keys and the terminal", () => {
    expect(TOPICS.slice(0, 4).map((t) => t.id)).toEqual(["guides", "features", "shortcuts", "cli"]);
    expect(SEARCH_TOPICS.slice(0, 4).map((t) => t.id)).toEqual(["features", "guides", "shortcuts", "cli"]);
    expect(new Set(SEARCH_TOPICS)).toEqual(new Set(TOPICS));
  });

  it("puts the feature named by the words first", () => {
    const lock = found("lock");
    expect(lock.features[0]).toBe("locked-groups");
    expect(lock.commands[0]).toBe("group lock");
    expect(lock.sections.slice(0, 2)).toEqual(["features", "cli"]);

    const find = found("find");
    expect(find.features[0]).toBe("find-in-page");
    expect(find.keys[0]).toMatch(/^Find/);
    expect(find.commands[0]).toBe("find");
    expect(find.sections).toEqual(["features", "shortcuts", "cli"]);

    // The feature named "Back and Forward" first, then those whose keys or commands go back.
    const back = found("back");
    expect(back.features[0]).toBe("back-forward");
    // Other features that only mention the word come after it; which ones changes as features are added.
    expect(back.features).toContain("revisions");
    expect(back.keys.some((k) => /back/i.test(k))).toBe(true);

    // A whole word in a title beats a title that only starts with it, and a feature's own words count.
    expect(found("fold").features[0]).toBe("fold-sections");
    expect(found("split").features[0]).toBe("side-by-side");
    expect(found("pinned").features[0]).toBe("pinned-tabs");
    expect(found("preview tab").features[0]).toBe("preview-tabs");
    expect(found("mark as read").features[0]).toBe("unread-files");
    expect(found("all projects").features[0]).toBe("search-panel");
    expect(found("scroll together").features[0]).toBe("scroll-together");
  });
});

describe("finding everything by its name", () => {
  // Every feature, palette command, key and terminal command shows up when its own name is typed in Help.
  it("finds every feature by its title", () => {
    const missed = FEATURES.filter((f) => !rankedFeatures(matcher(f.title), f.title).some((g) => g.id === f.id)).map((f) => f.id);
    expect(missed).toEqual([]);
  });

  it("finds every palette command through its feature", () => {
    const missed = allCommands()
      .filter((c) => !rankedFeatures(matcher(titleOf(c).replace("…", ""))).some((f) => f.commands?.includes(c.id)))
      .map((c) => c.id);
    expect(missed).toEqual([]);
  });

  it("finds every key by what it does", () => {
    const missed = shortcutRows()
      .filter((r) => !rankedShortcuts(matcher(r.title)).some((s) => s.title === r.title))
      .map((r) => r.title);
    expect(missed).toEqual([]);
  });

  it("finds every terminal command by its name", () => {
    const all = cliCommands.map(commandData);
    const missed = all.filter((c) => !rankedCommands(all, matcher(c.name), c.name).some((d) => d.name === c.name)).map((c) => c.name);
    expect(missed).toEqual([]);
  });
});

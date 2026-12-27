import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { shortcutText } from "../src/cli/commands/help";
import { parseCommandLine } from "../src/cli/parse";
import { Commands } from "../src/main/commands";
import { readStored, SETTINGS, type SettingSpec } from "../src/main/settings";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import { FEATURE_AREAS } from "../src/shared/features";
import { shortcutList, type ShortcutListRow } from "../src/shared/features/keys";
import type { CliRequest } from "../src/shared/contract";

// Every command that reads from the files without the app (features,
// shortcuts) must see a write the app answered a moment before.

// The commands that read without the app read FILEMARK_HOME: a fresh one, never the user's.
process.env.FILEMARK_HOME = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));

/** What a command prints for --json, read by the command line itself. */
function localData(...argv: string[]): unknown {
  const parsed = parseCommandLine([...argv, "--json"]);
  assert.equal(parsed.kind, "data", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "data" }>).data;
}

/** Every command that answers from the files, without the app. */
const LOCAL_READS: string[][] = [["shortcuts"], ["features"], ["shortcuts", "raw"], ["features", "shortcuts"]];

/** A value that is not the setting's default, as typed on the command line. */
function otherValue(spec: SettingSpec, at: number): string {
  const info = spec.kind;
  const now = spec.read(readStored({}));
  switch (info.type) {
    case "on-off":
      return now === true ? "off" : "on";
    case "choice":
      return info.choices.find((c) => c !== now)!;
    case "number":
      return String(now === info.min ? info.min + info.step : info.min);
    case "key":
      return `option+shift+F${(at % 12) + 1}`;
    case "accounts":
      return "acme=work";
    case "hosts":
      return "git.example.com";
  }
}

test("a read right after each write sees the write", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));
  const before = process.env.FILEMARK_HOME;
  process.env.FILEMARK_HOME = home;
  try {
    const state = new AppState(home);
    const windows = { broadcast: () => {}, forProject: () => undefined } as unknown as WindowManager;
    const commands = new Commands(state, windows);
    const run = (request: CliRequest) => commands.run(request);
    // What the app holds now; the local reads must say the same.
    const expected = (): ShortcutListRow[] => shortcutList(state.settings.stored.settings);
    const check = (after: string): void => {
      for (const argv of LOCAL_READS) {
        const data = localData(...argv);
        if (argv[0] === "shortcuts") {
          const want = expected().filter((r) => (data as ShortcutListRow[]).some((d) => d.title === r.title && d.area === r.area));
          assert.deepEqual(
            (data as ShortcutListRow[]).map((r) => [r.title, r.keys, r.changed, r.off]),
            want.sort((a, b) => FEATURE_AREAS.indexOf(a.area as never) - FEATURE_AREAS.indexOf(b.area as never)).map((r) => [r.title, r.keys, r.changed, r.off]),
            `${argv.join(" ")} after ${after}`,
          );
        }
      }
      // The keys the features list shows are the same as the shortcut list's.
      const shown = new Map(expected().filter((r) => r.command).map((r) => [r.command, r.keys]));
      for (const f of localData("features") as { commands: { id: string; keys: string[] }[] }[]) {
        for (const c of f.commands) if (shown.has(c.id)) assert.deepEqual(c.keys, shown.get(c.id), `features ${c.id} after ${after}`);
      }
    };
    check("nothing");
    for (const [at, spec] of SETTINGS.entries()) {
      await run({ cmd: "settings.set", name: spec.name, value: otherValue(spec, at) });
      check(`settings set ${spec.name}`);
    }
    for (const spec of SETTINGS) {
      await run({ cmd: "settings.reset", name: spec.name });
      check(`settings reset ${spec.name}`);
    }
    await run({ cmd: "settings.set", name: "shortcuts.toggle-raw", value: "option+cmd+r" });
    await run({ cmd: "settings.reset" });
    check("settings reset (all)");
  } finally {
    if (before === undefined) delete process.env.FILEMARK_HOME;
    else process.env.FILEMARK_HOME = before;
  }
});

test("the text of shortcuts has a line for every row of --json", () => {
  const all = shortcutList(readStored({}).settings);
  const queries = ["", "⌥⌘R", "raw", "tab", "Esc", "⌘W", "find", ...FEATURE_AREAS];
  for (const q of queries) {
    const rows = localData("shortcuts", ...(q ? [q] : [])) as ShortcutListRow[];
    const text = shortcutText(rows);
    for (const r of rows) assert.ok(text.includes(r.title), `"${r.title}" missing from the text of: shortcuts ${q}`);
    assert.equal(text.split("\n").filter((l) => l.startsWith("  ")).length, rows.length, `shortcuts ${q}`);
  }
  assert.ok(all.some((r) => r.changeable) && all.some((r) => !r.changeable));
});

test("shortcuts --json says which keys can be changed, and by what setting", () => {
  const rows = localData("shortcuts") as ShortcutListRow[];
  const raw = rows.find((r) => r.command === "raw")!;
  assert.deepEqual([raw.setting, raw.changeable, raw.place], ["shortcuts.toggle-raw", true, null]);
  const reopen = rows.find((r) => r.command === "reopen-tab")!;
  assert.deepEqual([reopen.setting, reopen.changeable], [null, false]);
  const regex = rows.find((r) => r.title === "Find in page: regular expression")!;
  assert.deepEqual([regex.setting, regex.changeable, regex.place], [null, false, "Find in page"]);
  // Every setting named there is one filemark settings set knows.
  const names = new Set(SETTINGS.map((s) => s.name));
  for (const r of rows) if (r.setting) assert.ok(names.has(r.setting), r.setting);
  assert.match(shortcutText(rows), /Keys with a \[setting\] can be changed: filemark settings set NAME KEY\. The others are fixed\./);
  assert.match(shortcutText([raw]), /Show raw text {2}\[shortcuts\.toggle-raw\]/);
});

test("settings set warns about every key on the same key, saying where it works", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));
  const commands = new Commands(new AppState(home), { broadcast: () => {}, forProject: () => undefined } as unknown as WindowManager);
  const set = async (value: string) => (await commands.run({ cmd: "settings.set", name: "shortcuts.toggle-raw", value })) as { clashes: string[]; sameKey: unknown[]; menuClash?: string };
  const regex = await set("option+cmd+r");
  assert.deepEqual(regex.clashes, []);
  assert.deepEqual(regex.sameKey, [
    { title: "Change files in the sidebar: reveal in Finder", command: null, place: "Change files in the sidebar", menu: false },
    { title: "Find in page: regular expression", command: null, place: "Find in page", menu: false },
    { title: "Search panel: regular expression", command: null, place: "Search panel", menu: false },
  ]);
  const menu = await set("option+cmd+i");
  assert.equal(menu.menuClash, "Toggle developer tools");
  assert.deepEqual(menu.sameKey, [{ title: "Toggle developer tools", command: "dev-tools", place: null, menu: true }]);
  // The digits go to a tab while Go to tab is on.
  assert.deepEqual((await set("3")).clashes, ["shortcuts.jump-to-tab"]);
  assert.deepEqual((await set("option+cmd+j")).sameKey, []);
});

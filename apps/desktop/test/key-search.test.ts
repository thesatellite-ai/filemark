import assert from "node:assert/strict";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { commandHelp } from "../src/cli/help";
import { parseCommandLine } from "../src/cli/parse";
import { allCommands } from "../src/cli/commands";
import { defaults, describe, parseValue, SETTINGS, settingNamed } from "../src/main/settings";
import type { ShortcutListRow } from "../src/shared/features/keys";

// The commands that read without the app read FILEMARK_HOME: a fresh one, never the user's.
process.env.FILEMARK_HOME = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));

const data = (...argv: string[]): unknown => {
  const parsed = parseCommandLine([...argv, "--json"]);
  assert.equal(parsed.kind, "data", argv.join(" "));
  return (parsed as Extract<typeof parsed, { kind: "data" }>).data;
};
const shortcuts = (...words: string[]) => data("shortcuts", ...words) as ShortcutListRow[];

test("what people call it finds the key and the feature", () => {
  const ids = (...words: string[]) => shortcuts(...words).map((s) => s.command);
  for (const words of ["finder", "file finder", "quick open", "find file"]) {
    assert.ok(ids(...words.split(" ")).includes("go-to-file"), words);
    assert.ok((data("features", ...words.split(" ")) as { id: string }[]).some((f) => f.id === "go-to-anything"), words);
  }
  assert.ok(ids("palette").includes("palette"));
  assert.ok(ids("close", "tab").includes("close-tab"));
  assert.ok((data("features", "palette") as { commands: { id: string }[] }[]).length > 0);
  assert.ok((data("features", "close", "tab") as { commands: { id: string }[] }[]).some((f) => f.commands.some((c) => c.id === "close-tab")));
});

test("a search that is one key finds that key first", () => {
  assert.deepEqual(shortcuts("]").map((r) => r.command), ["next-tab"]);
  assert.deepEqual(shortcuts("[").map((r) => r.command), ["previous-tab"]);
  // R is the key, not every word with an r.
  assert.deepEqual(shortcuts("R").map((r) => r.command), ["raw"]);
  assert.deepEqual(shortcuts("r").map((r) => r.command), ["raw"]);
  assert.deepEqual(shortcuts("F4").map((r) => r.command), ["next-result"]);
  assert.ok(shortcuts("Esc").length > 3 && shortcuts("Esc").every((r) => r.keys.includes("Esc")));
  assert.ok(shortcuts("4").some((r) => r.command === "go-to-tab"));
  // Words stay words: "tab" finds the tab shortcuts, not only the Tab key.
  assert.ok(shortcuts("tab").some((r) => r.command === "next-tab"));
  // A one-letter word no key has falls back to the text.
  assert.ok(shortcuts("q").length === 0 || shortcuts("q").every((r) => !r.keys.includes("Q")));
  // Features too: ] finds the feature with Next tab.
  const features = data("features", "]") as { id: string; commands: { id: string }[] }[];
  assert.ok(features.length > 0 && features.length < 5);
  assert.ok(features.some((f) => f.commands.some((c) => c.id === "next-tab")));
});

test("keys read as on the keyboard in text, and --json keeps the stored form next to it", () => {
  const raw = settingNamed("shortcuts.toggle-raw");
  const stored = defaults();
  raw.write(stored, parseValue(raw, "option+cmd+r"));
  const info = describe(stored, raw);
  assert.equal(info.value, "Mod+Alt+KeyR");
  assert.equal(info.valueText, "⌥⌘R");
  assert.equal(info.defaultText, "R");
  assert.equal(describe(defaults(), settingNamed("shortcuts.next-tab")).valueText, "]");
  // What the app shows can be typed back.
  assert.equal(parseValue(raw, "⌥⌘R"), "Mod+Alt+KeyR");
  assert.equal(parseValue(raw, "⇧F"), "Shift+KeyF");
  const get = allCommands.find((c) => c.name === "settings get")!;
  const text = String((get.render as (d: unknown) => string)(info));
  assert.match(text, /^shortcuts\.toggle-raw = ⌥⌘R$/m);
  assert.match(text, /^ {2}Default: R$/m);
  assert.doesNotMatch(text, /KeyR|Mod\+/);
  const list = String((allCommands.find((c) => c.name === "settings list")!.render as (d: unknown) => string)(SETTINGS.map((s) => describe(defaults(), s))));
  assert.doesNotMatch(list, /Key[A-Z]\b|Bracket|Mod\+/);
});

test("shortcut descriptions say nothing only true in Chrome", () => {
  for (const s of SETTINGS) assert.doesNotMatch(s.summary, /chrome|browser|extension|library sidebar/i, s.name);
  assert.equal(settingNamed("shortcuts.next-tab").summary, "Next tab: Activate the next tab.");
});

test("help settings set says what sameKey is", () => {
  const spec = allCommands.find((c) => c.name === "settings set")!;
  assert.match(commandHelp(spec), /sameKey lists the keys on it you can't change/);
});

test("keys are read without regard to case", () => {
  const raw = settingNamed("shortcuts.toggle-raw");
  assert.equal(parseValue(raw, "mod+keyb"), "Mod+KeyB");
  assert.equal(parseValue(raw, "Mod+KeyB"), "Mod+KeyB");
  assert.equal(parseValue(raw, "MOD+SHIFT+keyf"), "Mod+Shift+KeyF");
  assert.equal(parseValue(raw, "bracketright"), "BracketRight");
  assert.equal(parseValue(raw, "f4"), "F4");
  assert.equal(parseValue(raw, "digit3"), "Digit3");
  assert.equal(parseValue(raw, "OFF"), "off");
  assert.throws(() => parseValue(raw, "mod+keybb"), /is not a key/);
});

test("the keys macOS gives the standard menu items count as menu keys", () => {
  const raw = settingNamed("shortcuts.toggle-raw");
  const on = (key: string) => {
    const stored = defaults();
    raw.write(stored, parseValue(raw, key));
    return describe(stored, raw);
  };
  const quit = on("cmd+q");
  assert.equal(quit.menuClash, "Quit Filemark");
  assert.deepEqual(quit.sameKey, [{ title: "Quit Filemark", command: "quit", place: null, menu: true }]);
  assert.equal(on("cmd+c").menuClash, "Copy");
  assert.equal(on("cmd+m").menuClash, "Minimize");
  assert.equal(on("option+cmd+h").menuClash, "Hide others");
  // filemark shortcuts lists them, as keys of the whole app.
  const rows = shortcuts("⌘Q");
  assert.deepEqual(rows.map((r) => [r.title, r.place, r.changeable]), [["Mac menu keys: quit filemark", null, false]]);
});

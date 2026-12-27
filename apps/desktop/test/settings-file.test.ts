import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { THEMES } from "../../chrome-ext/src/app/themeOptions";
import { UserError } from "../src/main/errors";
import { defaults, parseKey, SETTINGS, settingNamed, type SettingValue } from "../src/main/settings";
import {
  changedValues,
  editSettingsText,
  newSettingsText,
  OLD_SHELF_COPY,
  readableKey,
  readSettingsFile,
  readSettingsText,
  SCHEMA_FILE,
  SettingsFile,
  settingsPath,
  settingsSchema,
  takeOldChanges,
} from "../src/main/settingsFile";

const home = (): string => realpathSync(mkdtempSync(join(tmpdir(), "fm-settings-")));
const spec = settingNamed;

/** A value other than the default, allowed by the setting. */
function otherValue(name: string): SettingValue {
  const s = spec(name);
  const fallback = s.read(defaults());
  const { kind } = s;
  if (kind.type === "choice") return kind.choices.find((c) => c !== fallback)!;
  if (kind.type === "number") return kind.max;
  if (kind.type === "on-off") return !fallback;
  if (kind.type === "accounts") return "acme=work, git.example.com/team=home";
  if (kind.type === "hosts") return "git.example.com";
  return "Mod+Alt+Shift+KeyQ";
}

const waitFor = async (what: string, ok: () => boolean): Promise<void> => {
  const end = Date.now() + 8000;
  while (!ok()) {
    if (Date.now() > end) assert.fail(`timed out: ${what}`);
    await new Promise((r) => setTimeout(r, 25));
  }
};

test("a key reads as people write it, and parses back to the stored key", () => {
  assert.equal(readableKey("Mod+Shift+KeyF"), "Cmd+Shift+F");
  assert.equal(readableKey("Mod+Alt+KeyJ"), "Cmd+Option+J");
  assert.equal(readableKey("BracketRight"), "]");
  assert.equal(readableKey("Mod+Digit1"), "Cmd+1");
  assert.equal(readableKey("off"), "off");
  for (const s of SETTINGS.filter((x) => x.kind.type === "key")) {
    const code = String(s.read(defaults()));
    if (code !== "off") assert.equal(parseKey(s, readableKey(code)), code, s.name);
  }
});

test("every setting written to the file reads back the same", () => {
  const stored = defaults();
  for (const s of SETTINGS) s.write(stored, otherValue(s.name));
  const text = newSettingsText("/home", changedValues(stored));
  const read = readSettingsText(text, defaults());
  assert.equal(read.ok, true);
  assert.deepEqual(read.warnings, []);
  for (const s of SETTINGS) assert.deepEqual(s.read(read.stored), s.read(stored), s.name);
});

test("a new file has the header, the schema link and only changed values", () => {
  const stored = defaults();
  spec("theme.mode").write(stored, "dark");
  spec("shortcuts.toggle-sidebar").write(stored, "Mod+Shift+KeyB");
  const text = newSettingsText("/data", changedValues(stored));
  assert.match(text, /^\/\/ Filemark settings/);
  assert.match(text, /\/data\/settings\.schema\.json/);
  assert.match(text, /"\$schema": "\.\/settings\.schema\.json"/);
  assert.match(text, /"theme\.mode": "dark"/);
  assert.match(text, /"shortcuts\.toggle-sidebar": "Cmd\+Shift\+B"/);
  assert.equal(text.match(/^\s+"/gm)!.length, 3, "only $schema and the two changed values");
});

test("a file that is not JSON keeps the last good values and says where", () => {
  const good = defaults();
  spec("theme.mode").write(good, "dark");
  const read = readSettingsText('{\n  "theme.mode": "sepia"\n  "json.indent": 4\n}\n', good);
  assert.equal(read.ok, false);
  assert.equal(read.stored, good);
  assert.equal(read.errors[0]!.line, 3);
  assert.match(read.errors[0]!.reason, /comma/i);
  assert.equal(readSettingsText("[1, 2]", good).ok, false, "not an object");
});

test("one wrong value drops only that value; an unknown name is a warning", () => {
  const last = defaults();
  spec("json.indent").write(last, 4);
  const text = ['{', '  // mine', '  "theme.mode": "dark",', '  "json.indent": 99,', '  "sidebar.folders-firts": false,', '  "breadcrumbs": "yes"', '}'].join("\n");
  const read = readSettingsText(text, last);
  assert.equal(read.ok, true);
  assert.equal(spec("theme.mode").read(read.stored), "dark");
  assert.equal(spec("json.indent").read(read.stored), 4, "the last good value stays");
  assert.equal(spec("breadcrumbs").read(read.stored), spec("breadcrumbs").read(defaults()));
  const byName = new Map(read.warnings.map((w) => [w.name, w]));
  assert.equal(byName.get("json.indent")!.line, 4);
  assert.match(byName.get("sidebar.folders-firts")!.reason, /no setting/);
  assert.match(byName.get("breadcrumbs")!.reason, /true or false/);
});

test("an edit keeps comments, order and the other lines", () => {
  const text = ['// top note', '{', '    "$schema": "./settings.schema.json",', '    // dark at night', '    "theme.mode": "dark",', '    "my.own": 1,', '    "json.indent": 4', '}', ''].join("\n");
  const next = editSettingsText(text, new Map<string, string | number | boolean | undefined>([["theme.mode", "sepia"], ["json.indent", undefined], ["breadcrumbs", false]]));
  assert.match(next, /^\/\/ top note\n/);
  assert.match(next, /    \/\/ dark at night\n    "theme\.mode": "sepia",\n    "my\.own": 1/);
  assert.doesNotMatch(next, /json\.indent/);
  assert.match(next, /\n    "breadcrumbs": false\n}/, "added at the end, with the file's indent");
});

test("the schema has every setting, with its default and what it allows", () => {
  const schema = settingsSchema() as { properties: Record<string, { default: unknown; enum?: unknown[]; minimum?: number; description: string }> };
  for (const s of SETTINGS) {
    const p = schema.properties[s.name];
    assert.ok(p, s.name);
    assert.ok(p.description.length > 10, s.name);
    if (s.kind.type === "choice") assert.ok(p.enum!.includes(p.default), s.name);
    if (s.kind.type === "number") assert.equal(p.minimum, s.kind.min);
  }
});

/** The parts of JSON Schema the settings schema uses, checked by hand. */
function schemaProblems(schema: { properties: Record<string, Record<string, unknown>>; additionalProperties: boolean }, value: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const [name, v] of Object.entries(value)) {
    const p = schema.properties[name];
    if (!p) {
      if (!schema.additionalProperties) out.push(`${name}: not allowed`);
      continue;
    }
    const type = p.type as string | undefined;
    if (type && (Array.isArray(v) ? "array" : typeof v) !== type) out.push(`${name}: not a ${type}`);
    if (Array.isArray(p.enum) && !p.enum.includes(v)) out.push(`${name}: not one of the values`);
    if (typeof p.minimum === "number" && typeof v === "number" && v < p.minimum) out.push(`${name}: below ${p.minimum}`);
    if (typeof p.maximum === "number" && typeof v === "number" && v > p.maximum) out.push(`${name}: above ${p.maximum}`);
  }
  return out;
}

test("every default passes the schema, the schema lists only real settings, and wrong values fail it", () => {
  const schema = settingsSchema() as Parameters<typeof schemaProblems>[0];
  const names = new Set(SETTINGS.map((s) => s.name));
  for (const name of Object.keys(schema.properties)) assert.ok(name === "$schema" || names.has(name), `${name} is no setting`);
  const all = Object.fromEntries(Object.entries(schema.properties).map(([n, p]) => [n, n === "$schema" ? "./settings.schema.json" : p.default]));
  assert.deepEqual(schemaProblems(schema, all), []);
  // What the file reads back is what the schema allows, value by value.
  const read = readSettingsText(JSON.stringify(all), defaults());
  assert.deepEqual([read.ok, read.warnings], [true, []]);
  for (const s of SETTINGS) {
    const p = schema.properties[s.name]!;
    if (s.kind.type === "choice") assert.equal((p.enumDescriptions as string[]).length, s.kind.choices.length, s.name);
    if (s.kind.type === "key") assert.ok((p.examples as string[]).includes("off"), s.name);
  }
  // Every theme of the app, read from its own list, neon included.
  assert.deepEqual(schema.properties["theme.mode"]!.enum, THEMES.map((t) => t.id));
  assert.ok(THEMES.some((t) => t.id === "neon"));
  const wrong = { "theme.mode": "no-such-theme", "json.indent": 99, "my.own": 1 };
  assert.deepEqual(schemaProblems(schema, wrong).map((p) => p.split(":")[0]).sort(), ["json.indent", "my.own", "theme.mode"]);
});

test("0.1.1 settings move once; the old shelf stays, with a copy", () => {
  const dir = home();
  mkdirSync(join(dir, "storage"));
  const shelf = JSON.stringify({ theme: { mode: "dark", fontSize: 18 }, settings: { siteRules: [{ pattern: "x" }], json: { indent: 4 } }, zoom: 1 });
  writeFileSync(join(dir, "storage", "global.json"), shelf);
  const file = new SettingsFile(dir, () => {});
  file.close();
  assert.equal(readFileSync(join(dir, "storage", "global.json"), "utf8"), shelf, "0.1.1 still finds its settings");
  assert.equal(readFileSync(join(dir, OLD_SHELF_COPY), "utf8"), shelf);
  assert.ok(existsSync(join(dir, SCHEMA_FILE)));
  assert.equal(spec("theme.mode").read(file.stored), "dark");
  assert.equal(spec("theme.text-size").read(file.stored), 18);
  assert.equal(spec("json.indent").read(file.stored), 4);
  const text = readFileSync(settingsPath(dir), "utf8");
  // Started again with nothing new from 0.1.1: the file stays as it is.
  new SettingsFile(dir, () => {}).close();
  assert.equal(readFileSync(settingsPath(dir), "utf8"), text);
});

test("writes keep the file's own lines, refuse a broken file, and take a value back out at its default", () => {
  const dir = home();
  const file = new SettingsFile(dir, () => {});
  try {
    file.write(new Map([[spec("theme.mode"), "dark"]]));
    writeFileSync(settingsPath(dir), readFileSync(settingsPath(dir), "utf8").replace('"theme.mode"', '// mine\n  "unknown.name": 1,\n  "theme.mode"'));
    file.reload();
    file.write(new Map([[spec("json.indent"), 4]]));
    file.write(new Map([[spec("theme.mode"), spec("theme.mode").read(defaults())]]));
    const text = readFileSync(settingsPath(dir), "utf8");
    assert.match(text, /\/\/ mine\n  "unknown\.name": 1,/);
    assert.match(text, /"json\.indent": 4/);
    assert.doesNotMatch(text, /theme\.mode/);
    writeFileSync(settingsPath(dir), '{ "json.indent": 2 ');
    file.reload();
    assert.equal(file.status().ok, false);
    assert.equal(spec("json.indent").read(file.stored), 4, "last good values stay");
    assert.throws(() => file.write(new Map([[spec("json.indent"), 8]])), (e: unknown) => e instanceof UserError && /line 1/.test(e.message));
    assert.equal(readFileSync(settingsPath(dir), "utf8"), '{ "json.indent": 2 ', "never written over");
  } finally {
    file.close();
  }
});

test("a file linked from a dotfiles folder stays a link", () => {
  const dir = home();
  const dots = home();
  writeFileSync(join(dots, "filemark.jsonc"), '// from my dotfiles\n{\n  "theme.mode": "dark"\n}\n');
  symlinkSync(join(dots, "filemark.jsonc"), settingsPath(dir));
  const file = new SettingsFile(dir, () => {});
  try {
    assert.equal(spec("theme.mode").read(file.stored), "dark");
    file.write(new Map([[spec("json.indent"), 4]]));
    assert.ok(lstatSync(settingsPath(dir)).isSymbolicLink());
    assert.match(readFileSync(join(dots, "filemark.jsonc"), "utf8"), /^\/\/ from my dotfiles\n[\s\S]*"json\.indent": 4/);
  } finally {
    file.close();
  }
});

test("a change on disk is read at once, also when an editor puts a new file in its place", async () => {
  const dir = home();
  const seen: string[][] = [];
  const file = new SettingsFile(dir, (parts) => seen.push(parts));
  try {
    writeFileSync(settingsPath(dir), '{ "theme.mode": "dark" }');
    await waitFor("write in place", () => spec("theme.mode").read(file.stored) === "dark");
    writeFileSync(join(dir, "tmp.jsonc"), '{ "theme.mode": "sepia", "json.indent": 4 }');
    renameSync(join(dir, "tmp.jsonc"), settingsPath(dir));
    await waitFor("replaced file", () => spec("json.indent").read(file.stored) === 4);
    assert.equal(spec("theme.mode").read(file.stored), "sepia");
    assert.ok(seen.some((p) => p.includes("settings")));
    writeFileSync(settingsPath(dir), '{ "theme.mode": ');
    await waitFor("broken file", () => !file.status().ok);
    assert.equal(spec("theme.mode").read(file.stored), "sepia");
  } finally {
    file.close();
  }
});

test("writes one right after the other both land", () => {
  const dir = home();
  const a = new SettingsFile(dir, () => {});
  const b = new SettingsFile(dir, () => {});
  try {
    a.write(new Map([[spec("theme.mode"), "dark"]]));
    b.write(new Map([[spec("json.indent"), 4]]));
    const read = readSettingsFile(dir);
    assert.equal(spec("theme.mode").read(read.stored), "dark");
    assert.equal(spec("json.indent").read(read.stored), 4);
  } finally {
    a.close();
    b.close();
  }
});

test("a file broken while the app was closed starts from the settings it last had", () => {
  const dir = home();
  const first = new SettingsFile(dir, () => {});
  first.write(new Map([[spec("theme.mode"), "dark"]]));
  first.close();
  writeFileSync(settingsPath(dir), '{ "theme.mode": "sepia" ');
  const next = new SettingsFile(dir, () => {});
  next.close();
  assert.equal(next.status().ok, false);
  assert.equal(spec("theme.mode").read(next.stored), "dark");
});

test("taking a value out keeps the comments around it and leaves valid JSON", () => {
  const text = ['{', '  // about the theme', '  "theme.mode": "dark",', '  // about the indent', '  "json.indent": 4,', '  "breadcrumbs": false // trailing', '}', ''].join("\n");
  const middle = editSettingsText(text, new Map([["json.indent", undefined]]));
  assert.equal(middle, ['{', '  // about the theme', '  "theme.mode": "dark",', '  // about the indent', '  "breadcrumbs": false // trailing', '}', ''].join("\n"));
  const last = editSettingsText(text, new Map([["breadcrumbs", undefined]]));
  assert.match(last, /"json\.indent": 4\n\s*\/\/ trailing\n}/, "the comma before it goes, its comment stays");
  assert.doesNotMatch(last, /breadcrumbs/);
  for (const out of [middle, last, editSettingsText(text, new Map([["theme.mode", undefined], ["json.indent", undefined], ["breadcrumbs", undefined]]))]) {
    assert.equal(readSettingsText(out, defaults()).ok, true, out);
  }
});

test("0.1.1 used again after the move: its changes come in at the next start, the file wins a clash, and both are said", () => {
  const dir = home();
  mkdirSync(join(dir, "storage"));
  const shelfPath = join(dir, "storage", "global.json");
  writeFileSync(shelfPath, JSON.stringify({ theme: { mode: "dark", fontSize: 18 }, settings: { json: { indent: 4 } } }));
  new SettingsFile(dir, () => {}).close();
  // The new version changes indent; then 0.1.1 changes the mode, the indent and the font size.
  const path = settingsPath(dir);
  writeFileSync(path, editSettingsText(readFileSync(path, "utf8"), new Map([["json.indent", 6]])));
  const defaultSize = spec("theme.text-size").read(defaults());
  writeFileSync(shelfPath, JSON.stringify({ theme: { mode: "sepia", fontSize: defaultSize }, settings: { json: { indent: 2 } } }));
  const file = new SettingsFile(dir, () => {});
  file.close();
  const notes = file.status().notes ?? [];
  assert.equal(spec("theme.mode").read(file.stored), "sepia");
  assert.equal(spec("json.indent").read(file.stored), 6, "the file changed it too, so the file wins");
  assert.match(notes.join("\n"), /Taken into settings\.jsonc from Filemark 0\.1\.1.*theme\.mode = "sepia"/);
  assert.match(notes.join("\n"), /json\.indent \(settings\.jsonc has 6, 0\.1\.1 has 2\)/);
  // Font size went back to its default in 0.1.1: the name leaves the file.
  assert.ok(!readFileSync(path, "utf8").includes("theme.text-size"));
  // Taken once: the next start says nothing.
  assert.deepEqual(takeOldChanges(dir), []);
});

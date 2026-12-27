import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { DEFAULT_THEME } from "../../../packages/viewer-core/src/themeDefaults";
import { ALL_SHORTCUTS, DEFAULT_SETTINGS } from "../../chrome-ext/src/app/settings";
import { UserError } from "../src/main/errors";
import { CURRENT, revisionInfo, storedRevisions, textOf, unifiedDiff } from "../src/main/revisions";
import { BROWSER_ONLY_FIELDS, defaults, describe, parseValue, readStored, SETTINGS, settingNamed } from "../src/main/settings";
import { AppState } from "../src/main/state";
import { StateFile } from "../src/main/stateFile";

/** Every stored leaf, as "json.indent"; per-shortcut maps count once per shortcut. */
function leaves(value: object, prefix = ""): string[] {
  return Object.entries(value).flatMap(([key, v]) => {
    const name = `${prefix}${key}`;
    if (key === "shortcuts" || key === "shortcutBindings") return ALL_SHORTCUTS.map((s) => `${name}.${s.id}`);
    return typeof v === "object" && v !== null && !Array.isArray(v) ? leaves(v, `${name}.`) : [name];
  });
}

test("every stored setting has a description", () => {
  const described = new Set(SETTINGS.flatMap((s) => s.fields));
  const settings = leaves(DEFAULT_SETTINGS).filter((f) => !BROWSER_ONLY_FIELDS.includes(f));
  const theme = Object.keys(DEFAULT_THEME);
  const missing = [...settings, ...theme].filter((f) => !described.has(f));
  assert.deepEqual(missing, [], "add these to SETTINGS in src/main/settings.ts");
  assert.equal(new Set(SETTINGS.map((s) => s.name)).size, SETTINGS.length, "names are unique");
});

test("each setting reads back the value it writes, and its default is allowed", () => {
  for (const spec of SETTINGS) {
    const stored = defaults();
    const info = describe(stored, spec);
    assert.deepEqual(parseValue(spec, String(info.default === true ? "on" : info.default === false ? "off" : info.default)), info.default, spec.name);
    const other =
      info.type === "choice" ? info.choices!.find((c) => c !== info.default)! : info.type === "number" ? info.max! : info.type === "on-off" ? !info.default : info.type === "key" ? "Mod+Shift+KeyQ" : info.type === "hosts" ? "git.example.com" : "acme=work";
    spec.write(stored, other);
    assert.deepEqual(spec.read(stored), other, spec.name);
  }
});

test("values are checked like the Settings page does", () => {
  const indent = settingNamed("json.indent");
  assert.equal(parseValue(indent, "4"), 4);
  assert.throws(() => parseValue(indent, "9"), /0 to 8/);
  assert.throws(() => parseValue(indent, "two"), UserError);
  const width = settingNamed("theme.github-width");
  // Its default is off the slider's steps, and still allowed.
  assert.equal(parseValue(width, String(DEFAULT_THEME.githubWidth)), DEFAULT_THEME.githubWidth);
  assert.equal(parseValue(settingNamed("theme.mode"), "DARK"), "dark");
  assert.throws(() => parseValue(settingNamed("theme.mode"), "purple"), /Allowed: /);
  assert.equal(parseValue(settingNamed("formats.csv"), "off"), false);
  assert.throws(() => settingNamed("theme.colour"), /Did you mean one of: theme\./);
});

test("shortcuts take a key, off, and show clashes", () => {
  const sidebar = settingNamed("shortcuts.toggle-sidebar");
  assert.equal(parseValue(sidebar, "cmd+shift+b"), "Mod+Shift+KeyB");
  assert.equal(parseValue(sidebar, "]"), "BracketRight");
  assert.equal(parseValue(sidebar, "Mod+KeyK"), "Mod+KeyK");
  assert.equal(parseValue(sidebar, "off"), "off");
  assert.throws(() => parseValue(sidebar, "ctrl+b"), /only cmd, option and shift/);

  const stored = defaults();
  sidebar.write(stored, "Mod+KeyK");
  assert.deepEqual(describe(stored, sidebar).clashes, ["shortcuts.search"]);
  sidebar.write(stored, "off");
  assert.equal(describe(stored, sidebar).value, "off");
  sidebar.write(stored, sidebar.read(defaults()));
  assert.equal(describe(stored, sidebar).value, "Mod+KeyB");
});

test("stored values are filled up with defaults", () => {
  const stored = readStored({ theme: { mode: "dark" }, settings: { json: { indent: 4 } } });
  assert.equal(stored.theme.mode, "dark");
  assert.equal(stored.theme.fontSize, DEFAULT_THEME.fontSize);
  assert.equal(stored.settings.json.indent, 4);
  assert.equal(stored.settings.json.theme, DEFAULT_SETTINGS.json.theme);
});

test("revisions are kept where the window keeps them, and diff as plain text", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "filemark-test-")));
  const shelf = new StateFile<Record<string, unknown>>(join(dir, "storage.json"), {}, (raw) => raw as Record<string, unknown>);
  const store = storedRevisions(shelf);
  await store.track("f1:PLAN.md");
  await store.appendRevision("f1:PLAN.md", "a\nb\n", 1000);
  await store.appendRevision("f1:PLAN.md", "a\nc\n", 2000);
  assert.deepEqual(shelf.value["fv:rev:tracked"], ["f1:PLAN.md"]);
  const revisions = await store.listRevisions("f1:PLAN.md");
  assert.deepEqual(revisions.map(revisionInfo), [
    { number: 1, savedAt: new Date(1000).toISOString(), lines: 3 },
    { number: 2, savedAt: new Date(2000).toISOString(), lines: 3 },
  ]);

  // Unchanged text: the two newest revisions, as the window's diff view.
  const latest = unifiedDiff(revisions, "a\nc\n", "PLAN.md");
  assert.equal(latest.from, "1");
  assert.equal(latest.to, "2");
  assert.match(latest.diff, /^--- PLAN.md \(revision 1\)\n\+\+\+ PLAN.md \(revision 2\)\n@@ -1,2 \+1,2 @@\n a\n-b\n\+c\n$/);
  // Changed text: the newest revision against it.
  assert.deepEqual([unifiedDiff(revisions, "a\nd\n", "PLAN.md").from, unifiedDiff(revisions, "a\nd\n", "PLAN.md").to], ["2", CURRENT]);
  assert.equal(unifiedDiff(revisions, "x", "PLAN.md", "1").to, CURRENT);
  assert.equal(unifiedDiff(revisions, "a\nc\n", "PLAN.md", "2", CURRENT).diff, "", "no change, no diff");
  assert.throws(() => unifiedDiff(revisions, "x", "PLAN.md", "7"), /no revision "7".*1 to 2/);
  assert.throws(() => unifiedDiff([], "x", "PLAN.md"), UserError);

  assert.equal(await store.removeRevision("f1:PLAN.md", "1"), true);
  assert.equal(await store.removeRevision("f1:PLAN.md", "1"), false);
  // Numbers are places, as the window shows them: the one left is now #1.
  const left = await store.listRevisions("f1:PLAN.md");
  assert.deepEqual(left.map(revisionInfo).map((r) => r.number), [1]);
  assert.equal(textOf(left, "1", ""), "a\nc\n");
  assert.throws(() => textOf(left, "2", ""), /1 to 1/);
});

/** A state folder as some other version of the app left it. */
function stateFrom(files: Record<string, unknown>): string {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "filemark-state-")));
  for (const [name, value] of Object.entries(files)) {
    mkdirSync(dirname(join(home, name)), { recursive: true });
    writeFileSync(join(home, name), JSON.stringify(value));
  }
  return home;
}

const readJson = (home: string, name: string): Record<string, unknown> => JSON.parse(readFileSync(join(home, name), "utf8")) as Record<string, unknown>;

test("state files from a newer version keep what this version does not know", () => {
  const folder = { id: "f1", path: "/work/site", label: "site", source: { kind: "local" }, colour: "teal" };
  const home = stateFrom({
    "projects.json": { version: 2, projects: [{ id: "p1", name: "Site", folders: [folder], addedAt: 1, lastOpenedAt: null, pinned: true }], open: ["p1"], layout: { columns: 2 } },
    "sessions/p1.json": {
      tabs: [{ folderId: "f1", relPath: "A.md", pinned: true }],
      active: null,
      scroll: {},
      groups: [{ id: "default", name: "Default", locked: false, tabs: [], active: null, scroll: {}, layout: "right" }],
      group: "default",
      bounds: null,
      futureMark: { folderId: "f1", relPath: "B.md" },
    },
    "storage/p1.json": { "folds:f1:A.md": ["intro"], futureKey: { a: 1 } },
  });
  const state = new AppState(home);
  const [project] = state.projects;
  assert.equal(project?.name, "Site");
  // Save every file once, as a session of this version would.
  state.updateProject(project!, { name: "Site 2" });
  const session = state.session("p1");
  assert.equal(session.value.tabs.length, 1);
  session.saveNow();
  const shelf = state.shelf("p1");
  shelf.value.appearance = { fontSize: 18 };
  shelf.saveNow();

  const projects = readJson(home, "projects.json");
  assert.deepEqual(projects.layout, { columns: 2 });
  const saved = (projects.projects as Record<string, unknown>[])[0]!;
  assert.equal(saved.pinned, true);
  assert.equal((saved.folders as Record<string, unknown>[])[0]!.colour, "teal");
  const savedSession = readJson(home, "sessions/p1.json");
  assert.deepEqual(savedSession.futureMark, { folderId: "f1", relPath: "B.md" });
  assert.equal((savedSession.tabs as Record<string, unknown>[])[0]!.pinned, true);
  assert.equal((savedSession.groups as Record<string, unknown>[])[0]!.layout, "right");
  assert.deepEqual(readJson(home, "storage/p1.json").futureKey, { a: 1 });
});

test("state files from an older version open with what is missing filled in", () => {
  const home = stateFrom({
    // Before groups, folder sources and launch times existed.
    "projects.json": { version: 1, projects: [{ id: "p1", name: "Old", folders: [{ id: "f1", path: "/work/old", label: "old" }] }], open: [] },
    "sessions/p1.json": { tabs: [{ folderId: "f1", relPath: "A.md" }], active: { folderId: "f1", relPath: "A.md" }, scroll: { "f1:A.md": 120 } },
  });
  const state = new AppState(home);
  assert.equal(state.projects[0]?.name, "Old");
  const session = state.session("p1").value;
  assert.equal(session.groups[0]?.id, "default");
  assert.deepEqual(session.tabs, [{ folderId: "f1", relPath: "A.md" }]);
  assert.deepEqual(session.active, { folderId: "f1", relPath: "A.md" });
  assert.deepEqual(readdirSync(home).filter((n) => n.includes("corrupt")), [], "nothing was set aside");
});

test("json.theme: a stored classic from the old default moves to auto once; a later pick stays", () => {
  const theme = (shelf: Record<string, unknown>): unknown => readStored(shelf).settings.json.theme;
  const old = (json: object) => ({ settings: { json } }); // saved before "auto" existed: no flag
  assert.equal(theme(old({ theme: "classic" })), "auto");
  assert.equal(theme(old({ theme: "monokai" })), "monokai");
  assert.equal(theme({}), "auto"); // never saved
  // Picked again after the move, through `filemark settings set`, then saved and read back.
  const stored = readStored(old({ theme: "classic" }));
  settingNamed("json.theme").write(stored, "classic");
  const saved = JSON.parse(JSON.stringify({ settings: stored.settings }));
  assert.equal(theme(saved), "classic");
  assert.equal(theme(JSON.parse(JSON.stringify({ settings: readStored(saved).settings }))), "classic");
});

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { defaults, SETTINGS } from "../src/main/settings";
import { allCommands } from "../src/cli/commands";
import { FEATURES } from "../src/shared/features";
import { shortcutList } from "../src/shared/features/keys";
import { matcher } from "../src/shared/features/search";
import { GUIDE_NAMES, GUIDE_TITLES, guidePlace } from "../src/shared/guideNames";
import { findGuides, guideOf, GUIDES } from "../src/shared/guides";
import { ROLE_MENU_ITEMS } from "../src/shared/menuCommands";
import { commandLines, problemWith, shellWords } from "./commandLines";

// docs/guides is read on GitHub, in the app's Help and in the terminal. These
// checks keep it true: every feature has its place, every command, key, setting
// and link in it exists.

const FOLDER = join(process.cwd(), "../../docs/guides");
const files = readdirSync(FOLDER).filter((f) => f.endsWith(".md"));

test("every guide file is in the app and in the index, under its own title", () => {
  assert.deepEqual(files.map((f) => f.slice(0, -3)).filter((n) => n !== "README").sort(), [...GUIDE_NAMES].sort());
  const index = readFileSync(join(FOLDER, "README.md"), "utf8");
  for (const guide of GUIDES) {
    assert.equal(guide.title, GUIDE_TITLES[guide.name]);
    assert.ok(index.includes(`[${guide.title}](./${guide.name}.md)`), `docs/guides/README.md has no row for ${guide.name}`);
    assert.ok(guide.summary && !guide.summary.includes("\n"), `${guide.name}: one paragraph under the title says what it is for`);
    assert.equal(new Set(guide.sections.map((s) => s.slug)).size, guide.sections.length, `${guide.name}: the same heading twice`);
    assert.equal(guide.sections.at(-1)?.slug, "good-to-know", `${guide.name}: it ends with its limits`);
    for (const s of guide.sections) assert.equal((s.text.match(/^```/gm) ?? []).length % 2, 0, `${guide.name}#${s.slug}: a "## " line inside a code block`);
  }
});

test("every feature has its place in a guide, and the guide shows its commands", () => {
  const missing: string[] = [];
  for (const f of FEATURES) {
    const place = guidePlace(f.guide);
    if (!place) {
      missing.push(`${f.id}: no guide "${f.guide}"`);
      continue;
    }
    const guide = guideOf(place.name);
    if (place.heading && !guide.sections.some((s) => s.slug === place.heading)) missing.push(`${f.id}: ${place.name}.md has no heading #${place.heading}`);
    for (const c of f.cli ?? []) {
      if (!new RegExp(`filemark ${c}(?![\\w-])`).test(guide.body)) missing.push(`${f.id}: ${place.name}.md does not show "filemark ${c}"`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every command line in the guides parses, and every command is in one", () => {
  const problems = files.flatMap((file) =>
    commandLines(readFileSync(join(FOLDER, file), "utf8")).flatMap((line) => {
      const problem = problemWith(line);
      return problem ? [`${file}: "${line}": ${problem}`] : [];
    }),
  );
  assert.deepEqual(problems, []);
  const text = GUIDES.map((g) => g.body).join("\n");
  assert.deepEqual(allCommands.map((c) => c.name).filter((name) => !new RegExp(`filemark ${name}(?![\\w-])`).test(text)), []);
});

test("every setting, view and palette name in a command exists", () => {
  const settings = new Set(SETTINGS.map((s) => s.name));
  for (const guide of GUIDES) {
    for (const line of commandLines(guide.body)) {
      const [, group, what, name] = shellWords(line);
      if (group === "settings" && ["get", "set", "reset"].includes(what!) && name) assert.ok(settings.has(name), `${guide.name}: no setting ${name}`);
    }
    for (const [, name] of guide.body.matchAll(/["`]((?:theme|sidebar|editor|shortcuts|github)\.[a-z-]+)["`]/g)) assert.ok(settings.has(name!), `${guide.name}: no setting ${name}`);
  }
});

test("every key in the guides is a key of the app", () => {
  // Keys of the Mac and of lists that need no name in the shortcut list.
  const known = new Set(["Enter", "Esc", "⌥", "⌘", "⌥⌘", "@", ">", ":40"]);
  for (const row of shortcutList(defaults().settings)) for (const keys of row.keys) for (const key of keys.split(/ or | then | /)) {
    // "⌃1…⌃9" is nine keys.
    const range = /^(\D*)1…\1?9$/.exec(key);
    if (range) for (let n = 1; n <= 9; n++) known.add(`${range[1]}${n}`);
    else known.add(key);
  }
  for (const item of ROLE_MENU_ITEMS) known.add(item.title);
  const wrong: string[] = [];
  for (const guide of GUIDES) {
    for (const [, span] of guide.body.replace(/```[^]*?```/g, "").matchAll(/`([^`\n]+)`/g)) {
      const isKey = /[⌘⌥⇧⌃]/.test(span!) || /^([A-Z]|F\d+|[[\]/\\]|Enter|Esc)$/.test(span!);
      if (isKey && !known.has(span!)) wrong.push(`${guide.name}: ${span}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test("every link in the guides leads somewhere", () => {
  const broken: string[] = [];
  for (const file of files) {
    const text = readFileSync(join(FOLDER, file), "utf8").replace(/```[^]*?```/g, "").replace(/`[^`\n]*`/g, "");
    for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^https?:/.test(href!)) continue;
      const [path, heading] = href!.split("#");
      const to = path ? resolve(dirname(join(FOLDER, file)), path) : join(FOLDER, file);
      const guide = GUIDES.find((g) => to === join(FOLDER, `${g.name}.md`));
      if (!existsSync(to) || (heading && !guide?.sections.some((s) => s.slug === heading))) broken.push(`${file}: ${href}`);
    }
  }
  assert.deepEqual(broken, []);
});

test("searching the guides finds the one named by the words first, with the parts that fit", () => {
  const found = findGuides(matcher("lock group"));
  assert.equal(found[0]!.guide.name, "tabs-groups-and-sides");
  assert.equal(found[0]!.sections[0]!.slug, "lock-a-group");
  assert.equal(findGuides(matcher("github"))[0]!.guide.name, "github");
  assert.equal(findGuides(matcher("")).length, GUIDE_NAMES.length);
  assert.deepEqual(findGuides(matcher("zeppelin")), []);
});

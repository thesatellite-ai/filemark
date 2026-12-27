import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { defaults, describe, parseValue, settingNamed } from "../src/main/settings";
import { digitKeysIn, systemDigitKeys, TEST_HOTKEYS_ENV } from "../src/main/systemKeys";
import { knownSplit, readSession } from "../src/main/tabGroups";
import { fixedKeysOn } from "../src/shared/features/keys";
import { menuItemOnKey } from "../src/shared/menuCommands";
import { APP_FOLDER, isAppTab, isAppTabId, pageAddress, pageOf, pageOfId, pageTabId } from "../src/shared/pages";

// Settings, Help and Shortcuts are tabs kept as addresses in a folder no
// project has; ⌥⌘1…⌥⌘9 show tab groups where the Mac keeps ⌃1.

const file = (relPath: string) => ({ folderId: "0b7c1a52-5c4f-4c8e-9a51-6f1f5d3e2a10", relPath });

test("a page tab has one address, and a file never reads as a page", () => {
  assert.equal(pageTabId("settings"), `${APP_FOLDER}:settings`);
  assert.equal(pageOf(pageAddress("help")), "help");
  assert.equal(pageOfId("filemark:shortcuts"), "shortcuts");
  assert.equal(pageOf(file("settings")), null);
  assert.equal(pageOfId("filemark:notes.md"), null);
  assert.equal(pageOfId("filemark:constructor"), null);
  // settings.jsonc is in the same folder: not a page, but not a project file either.
  assert.ok(isAppTab({ folderId: APP_FOLDER, relPath: "settings.jsonc" }) && isAppTabId("filemark:settings.jsonc") && isAppTabId(pageTabId("help")));
  assert.ok(!isAppTab(file("a.md")) && !isAppTabId(`${file("a.md").folderId}:a.md`));
});

test("a stored session keeps its page tabs, pinned and on the other side, next to the files", () => {
  const settings = pageAddress("settings");
  const raw = {
    tabs: [file("a.md"), settings, file("b.md")],
    active: settings,
    pinned: [settings],
    preview: null,
    scroll: {},
    split: { side: "left", ratio: 0.5, other: { tabs: [pageAddress("help"), file("c.md")], active: pageAddress("help"), pinned: [], preview: null, scroll: {} } },
  };
  const s = readSession(JSON.parse(JSON.stringify(raw)))!;
  assert.deepEqual(s.tabs, [settings, file("a.md"), file("b.md")], "pinned first, nothing lost");
  assert.deepEqual(s.active, settings);
  assert.deepEqual(s.pinned, [settings]);
  assert.deepEqual(s.split?.other.active, pageAddress("help"));
  // What a window sends is checked against the project's folders; pages pass.
  const known = (a: { folderId: string }) => isAppTab(a as never) || a.folderId === file("").folderId;
  assert.deepEqual(knownSplit(raw.split, known)?.other.tabs, [pageAddress("help"), file("c.md")]);
});

test("⌥⌘1 to ⌥⌘9 are free: no fixed key and no Mac menu item has them", () => {
  for (let n = 1; n <= 9; n++) {
    assert.deepEqual(fixedKeysOn(`Mod+Alt+Digit${n}`), [], `⌥⌘${n}`);
    assert.equal(menuItemOnKey(`Mod+Alt+Digit${n}`), undefined, `⌥⌘${n} in the menu`);
  }
});

test("both rows of group keys are settings that can be turned off, and a picked ⌥⌘3 names the row", () => {
  const stored = defaults();
  for (const name of ["shortcuts.group-keys-ctrl", "shortcuts.group-keys-alt-cmd"]) {
    const spec = settingNamed(name);
    assert.equal(describe(stored, spec).value, true, name);
    spec.write(stored, false);
    assert.equal(describe(stored, spec).value, false, name);
    spec.write(stored, true);
  }
  const sidebar = settingNamed("shortcuts.toggle-sidebar");
  sidebar.write(stored, parseValue(sidebar, "option+cmd+3"));
  assert.deepEqual(describe(stored, sidebar).clashes, ["shortcuts.group-keys-alt-cmd"]);
  settingNamed("shortcuts.group-keys-alt-cmd").write(stored, false);
  assert.deepEqual(describe(stored, sidebar).clashes, []);
});

const PLIST = (entries: string): string => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>AppleSymbolicHotKeys</key><dict>${entries}</dict></dict></plist>`;
const hotKey = (id: number, enabled: boolean, code: number, mods: number): string =>
  `<key>${id}</key><dict><key>enabled</key><${enabled}/><key>value</key><dict><key>parameters</key><array><integer>65535</integer><integer>${code}</integer><integer>${mods}</integer></array><key>type</key><string>standard</string></dict></dict>`;

test("the Mac's own digit keys are read from its shortcut list, only the enabled ones", { skip: process.platform !== "darwin" }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "filemark-hotkeys-"));
  const plist = join(dir, "hotkeys.plist");
  // Desktop 1 on ⌃1 and Desktop 2 on ⌃2 on, Desktop 3 off, one moved to ⌥⌘5.
  writeFileSync(plist, PLIST(hotKey(118, true, 18, 262144) + hotKey(119, true, 19, 262144) + hotKey(120, false, 20, 262144) + hotKey(60, true, 23, 524288 + 1048576)));
  assert.deepEqual(await digitKeysIn(plist), [
    { code: "Mod+Alt+Digit5", name: "a Mac keyboard shortcut" },
    { code: "Ctrl+Digit1", name: "Switch to Desktop 1" },
    { code: "Ctrl+Digit2", name: "Switch to Desktop 2" },
  ]);
  assert.deepEqual(await digitKeysIn(join(dir, "missing.plist")), [], "nothing when the list can't be read");
  // A hidden test app reads its stand-in, never the Mac's own list.
  assert.equal((await systemDigitKeys({ FILEMARK_HEADLESS: "1", [TEST_HOTKEYS_ENV]: plist })).length, 3);
  assert.deepEqual(await systemDigitKeys({ FILEMARK_HEADLESS: "1" }), []);
});

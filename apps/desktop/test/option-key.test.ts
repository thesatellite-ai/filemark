import assert from "node:assert/strict";
import { test } from "node:test";
import { defaults, describe, parseValue, settingNamed } from "../src/main/settings";
import { prettyKey } from "../src/shared/features/keys";

// `filemark settings set shortcuts.… option+cmd+j` keeps Option, as the Settings page does.
test("a shortcut set from the command line keeps Option", () => {
  const sidebar = settingNamed("shortcuts.toggle-sidebar");
  assert.equal(parseValue(sidebar, "option+cmd+j"), "Mod+Alt+KeyJ");
  assert.equal(parseValue(sidebar, "cmd+alt+j"), "Mod+Alt+KeyJ");
  assert.equal(parseValue(sidebar, "⌥+⌘+shift+j"), "Mod+Alt+Shift+KeyJ");
  assert.equal(parseValue(sidebar, "Mod+Alt+KeyJ"), "Mod+Alt+KeyJ");
  // Keys without Option read as before.
  assert.equal(parseValue(sidebar, "cmd+shift+b"), "Mod+Shift+KeyB");

  const stored = defaults();
  sidebar.write(stored, "Mod+Alt+KeyJ");
  settingNamed("shortcuts.search").write(stored, parseValue(sidebar, "option+cmd+j"));
  assert.deepEqual(describe(stored, sidebar).clashes, ["shortcuts.search"]);
  assert.equal(prettyKey("Mod+Alt+KeyJ", (code) => code.replace(/^Key/, "")), "⌥⌘J");
});

test("a shortcut on a Mac menu key names the menu item", () => {
  const sidebar = settingNamed("shortcuts.toggle-sidebar");
  const stored = defaults();
  assert.equal(describe(stored, sidebar).menuClash, undefined);
  sidebar.write(stored, parseValue(sidebar, "option+cmd+i"));
  assert.equal(describe(stored, sidebar).menuClash, "Toggle developer tools");
  sidebar.write(stored, parseValue(sidebar, "cmd+shift+w"));
  assert.equal(describe(stored, sidebar).menuClash, "Close window");
});

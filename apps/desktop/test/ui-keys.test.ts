import assert from "node:assert/strict";
import { test } from "node:test";
import { menuItemOf, parseKey } from "../src/main/ui/keys";

test("keys are read as people write them", () => {
  const p = parseKey("cmd+shift+p");
  assert.deepEqual([p.name, p.chord, p.key, p.code, p.modifiers, p.text], ["Cmd+Shift+P", "Mod+Shift+KeyP", "P", "KeyP", 12, undefined]);
  assert.equal(parseKey("a").text, "a");
  assert.equal(parseKey("A").modifiers, 8);
  assert.deepEqual([parseKey("?").code, parseKey("?").text, parseKey("?").modifiers], ["Slash", "?", 8]);
  assert.equal(parseKey("cmd++").code, "Equal");
  assert.equal(parseKey("Esc").key, "Escape");
  assert.equal(parseKey("enter").text, "\r");
  assert.equal(parseKey("space").text, " ");
  assert.equal(parseKey(" ").code, "Space");
});

test("a word that is no key is refused, with what to use for text", () => {
  for (const wrong of ["f13", "hello", "hyper+a", ""]) assert.throws(() => parseKey(wrong), /is not a key/, wrong);
  assert.throws(() => parseKey("hello"), /filemark ui type REF TEXT/);
});

test("text editing keys carry what the Mac does with them", () => {
  assert.deepEqual(parseKey("cmd+a").commands, ["selectAll"]);
  assert.deepEqual(parseKey("option+backspace").commands, ["deleteWordBackward"]);
  assert.deepEqual(parseKey("shift+left").commands, ["moveLeftAndModifySelection"]);
  assert.deepEqual(parseKey("cmd+shift+z").commands, ["redo"]);
  assert.deepEqual(parseKey("cmd+s").commands, []);
});

test("a menu key finds its menu item; one that reaches past the window is refused with the way to do it", () => {
  assert.equal(menuItemOf(parseKey("cmd+r"))?.id, "reload");
  assert.equal(menuItemOf(parseKey("a")), undefined);
  assert.throws(() => menuItemOf(parseKey("cmd+c")), /not pressed.*clipboard.*filemark ui snapshot/);
  assert.throws(() => menuItemOf(parseKey("cmd+v")), /filemark ui type/);
  assert.throws(() => menuItemOf(parseKey("cmd+q")), /filemark app quit/);
});

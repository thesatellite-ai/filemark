import assert from "node:assert/strict";
import { test } from "node:test";
import { fileId } from "../src/shared/contract";
import { knownSplit, readSession } from "../src/main/tabGroups";
import { appTabAddress, appViewName, appViewOf, appViewOfId, changesAddress, changesOfId, changesTabId, compareAddress, compareName, compareOfId, compareTabId, comparedFiles, isAppTab, isAppTabId, pageTabId } from "../src/shared/pages";
import { moveId, rekey } from "../src/shared/rekey";

// A compare tab is an app tab whose address holds the two files: one tab per
// pair, kept with the session, and moved along when a compared file moves.

const FOLDER = "0b7c1a52-5c4f-4c8e-9a51-6f1f5d3e2a10";
const file = (relPath: string) => ({ folderId: FOLDER, relPath });
const A = fileId(file("docs/a.md"));
const B = fileId(file("notes/b.md"));

test("a compare tab's id gives back its pair, and nothing else reads as one", () => {
  for (const pair of [{ left: A, right: B }, { left: null, right: A }]) {
    const id = compareTabId(pair);
    assert.ok(isAppTabId(id) && isAppTab(compareAddress(pair)));
    assert.deepEqual(compareOfId(id), pair);
    assert.deepEqual(appViewOf(compareAddress(pair)), { kind: "compare", pair });
    assert.deepEqual(appTabAddress(id), compareAddress(pair));
  }
  assert.deepEqual(comparedFiles({ left: null, right: A }), [A]);
  assert.equal(compareOfId(A), null);
  assert.equal(compareOfId(pageTabId("settings")), null);
  assert.equal(compareOfId("filemark:compare"), null);
  assert.equal(compareOfId(`filemark:compare\n${A}`), null);
  assert.equal(appViewOfId("filemark:settings.jsonc"), null, "settings.jsonc is a file");
  assert.equal(appTabAddress(A), null);
});

test("one tab per pair: the same pair again is the same id, another pair or order another tab", () => {
  assert.equal(compareTabId({ left: A, right: B }), compareTabId({ left: A, right: B }));
  assert.notEqual(compareTabId({ left: A, right: B }), compareTabId({ left: B, right: A }));
  assert.notEqual(compareTabId({ left: null, right: A }), compareTabId({ left: A, right: B }));
});

test("the tab's name is the two file names, or the file and the disk", () => {
  assert.equal(compareName({ left: A, right: B }), "a.md ↔ b.md");
  assert.equal(compareName({ left: null, right: A }), "a.md (on disk ↔ yours)");
  assert.equal(compareName({ left: A, right: fileId(file("old/a.md")) }), "docs/a.md ↔ old/a.md");
  assert.equal(appViewName(compareTabId({ left: A, right: B })), "a.md ↔ b.md");
  assert.equal(appViewName(pageTabId("help")), "Help");
  assert.equal(appViewName(A), null);
});

test("a stored session keeps its compare tabs, pinned and on the other side", () => {
  const files = compareAddress({ left: A, right: B });
  const disk = compareAddress({ left: null, right: A });
  const raw = {
    tabs: [file("docs/a.md"), files],
    active: files,
    pinned: [files],
    preview: null,
    scroll: {},
    split: { side: "left", ratio: 0.5, other: { tabs: [disk], active: disk, pinned: [], preview: null, scroll: {} } },
  };
  const s = readSession(JSON.parse(JSON.stringify(raw)))!;
  assert.deepEqual(s.tabs, [files, file("docs/a.md")]);
  assert.deepEqual(s.active, files);
  assert.deepEqual(s.split?.other.active, disk);
  const known = (a: { folderId: string }) => isAppTab(a as never) || a.folderId === FOLDER;
  assert.deepEqual(knownSplit(raw.split, known)?.other.tabs, [disk]);
});

test("renaming or moving a compared file moves its compare tabs, in ids and stored addresses", () => {
  const rename = [{ from: file("docs/a.md"), to: file("docs/c.md"), folder: false }];
  const C = fileId(file("docs/c.md"));
  assert.equal(moveId(compareTabId({ left: A, right: B }), rename), compareTabId({ left: C, right: B }));
  assert.equal(moveId(compareTabId({ left: null, right: A }), rename), compareTabId({ left: null, right: C }));
  assert.equal(moveId(compareTabId({ left: B, right: fileId(file("docs/a.md.bak")) }), rename), compareTabId({ left: B, right: fileId(file("docs/a.md.bak")) }), "a longer name is another file");
  const folderMove = [{ from: file("docs"), to: file("archive/docs"), folder: true }];
  assert.equal(moveId(compareTabId({ left: A, right: B }), folderMove), compareTabId({ left: fileId(file("archive/docs/a.md")), right: B }));
  // As main keeps it: the session's addresses.
  const session = { tabs: [compareAddress({ left: A, right: B })], active: compareAddress({ left: null, right: A }) };
  assert.deepEqual(rekey(session, rename), { tabs: [compareAddress({ left: C, right: B })], active: compareAddress({ left: null, right: C }) });
});

test("a changes tab holds its file: one per file, kept with the session, and moved along with it", () => {
  const id = changesTabId(A);
  assert.ok(isAppTabId(id) && isAppTab(changesAddress(A)));
  assert.equal(changesOfId(id), A);
  assert.deepEqual(appViewOf(changesAddress(A)), { kind: "changes", file: A });
  assert.equal(appViewName(id), "a.md (changes)");
  for (const other of [A, pageTabId("needs"), compareTabId({ left: A, right: B }), "filemark:changes", "filemark:changes\n"]) assert.equal(changesOfId(other), null, other);
  assert.equal(compareOfId(id), null);
  const raw = { tabs: [file("docs/a.md"), changesAddress(A), { folderId: "filemark", relPath: "needs" }], active: changesAddress(A), pinned: [], preview: null, scroll: {} };
  assert.deepEqual(readSession(JSON.parse(JSON.stringify(raw)))!.tabs, raw.tabs);
  const rename = [{ from: file("docs/a.md"), to: file("docs/c.md"), folder: false }];
  assert.equal(moveId(id, rename), changesTabId(fileId(file("docs/c.md"))));
  assert.deepEqual(rekey(raw, rename).active, changesAddress(fileId(file("docs/c.md"))));
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { entriesOf, filterEntries, hiddenDirs, isPart, parentOf, partsOf, placeOf, type CrumbFile, type CrumbFolder } from "../src/renderer/src/breadcrumbs/crumbs";

const folders: Record<string, CrumbFolder> = {
  a: { id: "a", name: "garden", rootPath: "/home/sam/garden" },
  b: { id: "b", name: "kitchen", label: "Recipes" },
};

const file = (folderId: string, path: string): CrumbFile => ({ id: `${folderId}:${path}`, name: path.split("/").pop()!, path, folderId });

const files = [
  file("a", "README.md"),
  file("a", "plants/trees/oak.md"),
  file("a", "plants/trees/ash.md"),
  file("a", "plants/herbs/mint.md"),
  file("a", "plants/notes.md"),
  file("a", "plants/Item 10.md"),
  file("a", "plants/Item 9.md"),
  file("b", "soup.md"),
];

test("breadcrumbs: folder, each directory, then the file, with disk paths on hover", () => {
  const parts = partsOf(files[1]!, folders);
  assert.deepEqual(
    parts.map((p) => [p.kind, p.label, p.title]),
    [
      ["folder", "garden", "/home/sam/garden"],
      ["dir", "plants", "/home/sam/garden/plants"],
      ["dir", "trees", "/home/sam/garden/plants/trees"],
      ["file", "oak.md", "/home/sam/garden/plants/trees/oak.md"],
    ],
  );
  // The folder's own name for the sidebar wins; without a disk path, the name shows.
  assert.deepEqual(
    partsOf(files[7]!, folders).map((p) => [p.label, p.title]),
    [
      ["Recipes", "Recipes"],
      ["soup.md", "Recipes/soup.md"],
    ],
  );
});

test("breadcrumbs: each part lists its neighbours, directories first, numbers in order", () => {
  const parts = partsOf(files[4]!, folders);
  const list = entriesOf(placeOf(parts.at(-1)!), files, folders);
  assert.deepEqual(
    list.map((e) => e.label),
    ["herbs", "trees", "Item 9.md", "Item 10.md", "notes.md"],
  );
  assert.ok(list.some((e) => isPart(e, parts.at(-1)!)));
  // The directory part lists what its parent holds.
  assert.deepEqual(
    entriesOf(placeOf(parts[1]!), files, folders).map((e) => e.label),
    ["plants", "README.md"],
  );
  // The folder part lists the project's folders.
  assert.deepEqual(
    entriesOf(placeOf(parts[0]!), files, folders).map((e) => e.label),
    ["garden", "Recipes"],
  );
});

test("breadcrumbs: going up stops at the folders, or at the top of the only folder", () => {
  assert.deepEqual(parentOf({ kind: "dir", folderId: "a", dir: "plants/trees" }, 2), { kind: "dir", folderId: "a", dir: "plants" });
  assert.deepEqual(parentOf({ kind: "dir", folderId: "a", dir: "" }, 2), { kind: "folders" });
  assert.equal(parentOf({ kind: "dir", folderId: "a", dir: "" }, 1), null);
  assert.equal(parentOf({ kind: "folders" }, 2), null);
});

test("breadcrumbs: long paths lose directories from the middle first", () => {
  assert.deepEqual(hiddenDirs(5, 0), []);
  assert.deepEqual(hiddenDirs(5, 1), [1]);
  assert.deepEqual(hiddenDirs(5, 3), [1, 2, 3]);
  assert.deepEqual(hiddenDirs(5, 4), [1, 2, 3, 4]);
  assert.deepEqual(hiddenDirs(5, 5), [0, 1, 2, 3, 4]);
  assert.deepEqual(hiddenDirs(2, 9), [0, 1]);
});

test("breadcrumbs: the list filter keeps names that hold the typed text", () => {
  const list = entriesOf({ kind: "dir", folderId: "a", dir: "plants" }, files, folders);
  assert.deepEqual(filterEntries(list, "ITEM").map((e) => e.label), ["Item 9.md", "Item 10.md"]);
  assert.equal(filterEntries(list, "  ").length, list.length);
});

test("breadcrumbs: 5,000 files list in a blink", () => {
  const many = Array.from({ length: 5000 }, (_, i) => file("a", `docs/area-${i % 50}/note-${i}.md`));
  const started = performance.now();
  const list = entriesOf({ kind: "dir", folderId: "a", dir: "docs/area-7" }, many, folders);
  assert.equal(list.length, 100);
  assert.ok(performance.now() - started < 50);
});

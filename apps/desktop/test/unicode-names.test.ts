import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Commands } from "../src/main/commands";
import { matchProject } from "../src/main/match";
import { AppState } from "../src/main/state";
import type { WindowManager } from "../src/main/windows";
import { filterEntries } from "../src/renderer/src/breadcrumbs/crumbs";
import type { CliRequest } from "../src/shared/contract";
import { ProjectLinks, wikilinkHref } from "../src/shared/linkRules";
import { keeps, makeFilter } from "../src/shared/searchFilter";
import { compile, matchLine, mayMatch, PLAIN } from "../src/shared/textMatch";

void testHome;

// "Résumé" written as one letter per accent, and as a letter followed by an accent.
const ONE = "R\u00e9sum\u00e9";
const TWO = "Re\u0301sume\u0301";

const pattern = (query: string) => {
  const c = compile(query, PLAIN);
  assert.ok(c.ok);
  return c.pattern;
};

test("search and find match accents in either Unicode form, and the spans are of the text as written", () => {
  assert.deepEqual(matchLine(pattern(ONE), `${TWO}.md`), [[0, TWO.length]], "a name stored with separate accents");
  assert.deepEqual(matchLine(pattern(TWO), `My ${ONE}`), [[3, 3 + ONE.length]], "a query typed with separate accents");
  assert.deepEqual(matchLine(pattern("sum"), `${TWO} sum`), [[3, 6], [9, 12]], "spans after a joined letter stay in place");
  assert.ok(mayMatch(pattern(ONE), PLAIN, `x\n${TWO}\n`));
  const whole = compile(ONE, { ...PLAIN, wholeWord: true });
  assert.ok(whole.ok && matchLine(whole.pattern, `a ${TWO} b`).length === 1);
});

test("the files filter, quick lists and project names take either form", () => {
  assert.ok(keeps(makeFilter([ONE.toLowerCase()], []), "docs", `${TWO}/plan.md`));
  assert.ok(!keeps(makeFilter([], [ONE]), "docs", `${TWO}/plan.md`));
  assert.deepEqual(filterEntries([{ label: `${TWO}.md` }, { label: "other.md" }], "résu").map((e) => e.label), [`${TWO}.md`]);
  const project = { id: "p1", name: TWO, folders: [], addedAt: 0, lastOpenedAt: null };
  assert.equal(matchProject([project], ONE.toUpperCase()).kind, "one");
});

test("a link finds a file whose name is stored in the other form, at its name on disk", () => {
  const folders = [{ id: "f", path: "/w" }];
  const file = { folderId: "f", relPath: `notes/${TWO}.md` };
  const doc = { folderId: "f", relPath: "a.md" };
  const links = new ProjectLinks(folders, [doc, file, { folderId: "f", relPath: `${TWO}/README.md` }], null);
  assert.deepEqual(links.resolve(`notes/${ONE}.md`, doc), { kind: "file", file, target: {} });
  assert.deepEqual(links.resolve(wikilinkHref(ONE.toLowerCase()), doc), { kind: "file", file, target: {} }, "a [[Name]] link");
  assert.deepEqual(links.resolve(`./${ONE}/`, doc), { kind: "file", file: { folderId: "f", relPath: `${TWO}/README.md` }, target: {} }, "a folder link opens its README");
});

function setUp() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-names-")));
  const folder = (rel: string) => {
    const path = join(root, rel);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "a.md"), "# A\n");
    return path;
  };
  const state = new AppState(join(root, "home"));
  const windows = { all: () => [], isOpen: () => false, forProject: () => undefined, focused: () => undefined, fileListeners: new Set(), updateTitle() {}, broadcast() {}, projectChanged: async () => {} };
  const commands = new Commands(state, windows as unknown as WindowManager);
  const run = (r: object) => commands.run(r as CliRequest);
  return { root, folder, state, run };
}

test("two projects never get one name: a typed name is refused, a folder's name gets a number", async () => {
  const { folder, state, run } = setUp();
  const bob = state.addProject([folder("one/Bob")], "Bob");
  await assert.rejects(run({ cmd: "project.add", paths: [folder("x")], name: "bob", open: false, background: false }), (e: Error & { code?: string }) => e.code === "invalid" && /already called "Bob"/.test(e.message) && e.message.includes(bob.id));
  state.addProject([folder("one/Résumé")], ONE);
  await assert.rejects(run({ cmd: "project.add", paths: [folder("y")], name: TWO, open: false, background: false }), /already called/, "the other Unicode form");
  // Named after its folder: a number is added.
  const second = state.addProject([folder("two/Bob")]);
  const third = state.addProject([folder("three/bob")]);
  assert.deepEqual([second.name, third.name], ["Bob 2", "bob 3"]);
  // The same folders again still give back their project, name and all.
  assert.equal(((await run({ cmd: "project.add", paths: [folder("two/Bob")], name: "Bob", open: false, background: false })) as { id: string }).id, second.id);
  // A rename onto another project's name is refused; its own name in other capitals is fine.
  await assert.rejects(run({ cmd: "project.rename", project: second.id, name: "BOB" }), /already called "Bob"/);
  await run({ cmd: "project.rename", project: bob.id, name: "BOB" });
  assert.equal(bob.name, "BOB");
  assert.equal(state.projects.filter((p) => p.name.toLowerCase() === "bob").length, 1);
});

test("two adds with one name at once make one project; twins from before still work by id", async () => {
  const { folder, state, run } = setUp();
  const both = await Promise.allSettled([
    run({ cmd: "project.add", paths: [folder("c1")], name: "Twin", open: false, background: false }),
    run({ cmd: "project.add", paths: [folder("c2")], name: "Twin", open: false, background: false }),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(state.projects.filter((p) => p.name === "Twin").length, 1);
  // Kept from an older version: two with one name.
  const twin = state.projects.find((p) => p.name === "Twin")!;
  const older = { ...twin, id: "older-twin", folders: [] };
  state.projects.push(older);
  await assert.rejects(run({ cmd: "project.show", project: "Twin" }), (e: Error & { code?: string }) => e.code === "ambiguous" && e.message.includes(twin.id) && e.message.includes("older-twin"));
  assert.equal(((await run({ cmd: "project.show", project: "older-twin" })) as { id: string }).id, "older-twin");
});

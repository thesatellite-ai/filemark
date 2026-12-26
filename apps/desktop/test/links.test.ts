import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answerPaths, checkLinks, fileLinks } from "../src/main/links";
import { walkFolder } from "../src/main/files";
import { foldersContaining } from "../src/main/match";
import type { CommandContext } from "../src/main/commands/handlers";
import type { FileAddress, Project } from "../src/shared/contract";
import { cleanPath, linkBases, parseLink, ProjectLinks } from "../src/shared/linkRules";

const scratch = (): string => realpathSync(mkdtempSync(join(tmpdir(), "filemark-links-")));
const write = (path: string, text = "x"): void => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
const folder = (id: string, path: string) => ({ id, path, label: id, source: { kind: "local" as const } });
const at = (folderId: string, relPath: string): FileAddress => ({ folderId, relPath });

test("parseLink reads every form a document uses", () => {
  assert.deepEqual(parseLink("guide.md"), { kind: "path", path: "guide.md", target: {} });
  assert.deepEqual(parseLink("guide.md#Set%20up"), { kind: "path", path: "guide.md", target: { heading: "Set up" } });
  assert.deepEqual(parseLink("guide.md#L12"), { kind: "path", path: "guide.md", target: { line: 12 } });
  assert.deepEqual(parseLink("guide.md#L12-L20"), { kind: "path", path: "guide.md", target: { line: 12 } });
  assert.deepEqual(parseLink("guide.md:12"), { kind: "path", path: "guide.md", target: { line: 12 } });
  assert.deepEqual(parseLink("docs/my%20guide.md?x=1"), { kind: "path", path: "docs/my guide.md", target: {} });
  assert.deepEqual(parseLink("file:///tmp/a%20b.md#top"), { kind: "path", path: "/tmp/a b.md", target: { heading: "top" } });
  assert.deepEqual(parseLink("file://localhost/tmp/a.md"), { kind: "path", path: "/tmp/a.md", target: {} });
  assert.deepEqual(parseLink("file://server/share/a.md"), { kind: "ignore" });
  assert.deepEqual(parseLink("#setup"), { kind: "here", target: { heading: "setup" } });
  assert.deepEqual(parseLink("#L7"), { kind: "here", target: { line: 7 } });
  assert.deepEqual(parseLink("https://example.com/a.md"), { kind: "web", url: "https://example.com/a.md" });
  assert.deepEqual(parseLink("mailto:someone@example.com"), { kind: "web", url: "mailto:someone@example.com" });
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "blob:abc", "vscode://file/x", "a%00b.md"]) {
    assert.equal(parseLink(bad).kind, "ignore", bad);
  }
  assert.deepEqual(parseLink("wikilink:docs%2FGuide%23Setup"), { kind: "wiki", name: "docs/Guide", target: { heading: "Setup" } });
  assert.deepEqual(parseLink("wikilink:%23Setup"), { kind: "here", target: { heading: "Setup" } });
  // Undecodable text stays as written and then finds nothing.
  assert.deepEqual(parseLink("bad%zz.md"), { kind: "path", path: "bad%zz.md", target: {} });
});

test("paths are cleaned, and /x starts at the folder, then the disk", () => {
  const from = { path: "/w/docs/a/x.md", root: "/w/docs", home: "/home/u" };
  assert.deepEqual(linkBases("../b.md", from), ["/w/docs/b.md"]);
  assert.deepEqual(linkBases("../../../../etc/passwd", from), ["/etc/passwd"]);
  assert.deepEqual(linkBases("./%2e%2e/b.md".replace("%2e%2e", ".."), from), ["/w/docs/b.md"]);
  assert.deepEqual(linkBases("/guide.md", from), ["/w/docs/guide.md", "/guide.md"]);
  assert.deepEqual(linkBases("~/notes/a.md", from), ["/home/u/notes/a.md"]);
  assert.deepEqual(linkBases("~/notes/a.md", { ...from, home: null }), ["~/notes/a.md"]);
  assert.equal(cleanPath("/a/./b//../c/"), "/a/c");
});

test("a project resolves its own files, folders and wikilinks", () => {
  const links = new ProjectLinks(
    [folder("d", "/w/docs"), folder("n", "/w/notes")],
    [
      at("d", "a/x.md"),
      at("d", "a/Guide.md"),
      at("d", "guide/README.md"),
      at("d", "b/Guide.md"),
      at("d", "plans/setup.md"),
      at("d", "plans/deep/one.md"),
      at("n", "Guide.md"),
      at("n", "ideas.md"),
      at("n", "my-guide.md"),
      at("d", "c/Twin.md"),
      at("d", "e/twin.md"),
    ],
    null,
  );
  const from = at("d", "a/x.md");
  const file = (folderId: string, relPath: string, target = {}) => ({ kind: "file", file: at(folderId, relPath), target });
  assert.deepEqual(links.resolve("Guide.md", from), file("d", "a/Guide.md"));
  assert.deepEqual(links.resolve("./Guide", from), file("d", "a/Guide.md"));
  assert.deepEqual(links.resolve("../guide/", from), file("d", "guide/README.md"));
  assert.deepEqual(links.resolve("../guide", from), file("d", "guide/README.md"));
  assert.deepEqual(links.resolve("/plans/setup.md#Steps", from), file("d", "plans/setup.md", { heading: "Steps" }));
  assert.deepEqual(links.resolve("../plans", from), { kind: "folder", file: at("d", "plans") });
  // `..` that leaves the folder, into another folder of the project.
  assert.deepEqual(links.resolve("../../notes/ideas.md:3", from), file("n", "ideas.md", { line: 3 }));
  assert.deepEqual(links.resolve("file:///w/notes/ideas.md", from), file("n", "ideas.md"));
  // Not among the files: main is asked, with every place it can mean.
  assert.deepEqual(links.resolve("../../elsewhere/a.md", from), { kind: "ask", paths: ["/w/elsewhere/a.md"], target: {} });
  assert.deepEqual(links.resolve("/tmp/a.md", from), { kind: "ask", paths: ["/w/docs/tmp/a.md", "/tmp/a.md"], target: {} });
  assert.deepEqual(links.resolve("~/a.md", from), { kind: "ask", paths: ["~/a.md"], target: {} });
  assert.deepEqual(links.resolve("../pic.png", from), { kind: "ask", paths: ["/w/docs/pic.png"], target: {} });

  // Wikilinks: same directory, then same folder, then the project; capitals and endings don't matter.
  assert.deepEqual(links.resolve("wikilink:guide", from), file("d", "a/Guide.md"));
  assert.deepEqual(links.resolve("wikilink:GUIDE.md#Setup", from), file("d", "a/Guide.md", { heading: "Setup" }));
  assert.deepEqual(links.resolve("wikilink:b%2FGuide", from), file("d", "b/Guide.md"));
  assert.deepEqual(links.resolve("wikilink:setup", from), file("d", "plans/setup.md"));
  assert.deepEqual(links.resolve("wikilink:ideas", from), file("n", "ideas.md"));
  assert.deepEqual(links.resolve("wikilink:My%20Guide", from), file("n", "my-guide.md"));
  assert.deepEqual(links.resolve("wikilink:twin", from), { kind: "choose", files: [at("d", "c/Twin.md"), at("d", "e/twin.md")], target: {} });
  assert.deepEqual(links.resolve("wikilink:Nothing", from), { kind: "missing", looked: "[[Nothing]]" });
  assert.deepEqual(links.resolve("wikilink:guide", at("n", "ideas.md")), file("n", "Guide.md"));
});

/** A command context with just what the link code uses. */
function context(projects: Project[]): CommandContext {
  return {
    locate(path: string) {
      const m = foldersContaining(projects, path).filter((x) => x.relPath !== "")[0];
      if (!m) throw new Error("in no project");
      return { project: m.project, address: { folderId: m.folder.id, relPath: m.relPath } };
    },
    find: (key: string) => projects.find((p) => p.id === key || p.name === key)!,
    async files(project: Project) {
      const out = [];
      for (const f of project.folders) {
        for (const entry of (await walkFolder(f)).files.values()) out.push({ entry, path: join(f.path, entry.relPath) });
      }
      return out;
    },
  } as unknown as CommandContext;
}

test("main answers from the disk: projects, no project, other kinds, folders, links", async () => {
  const root = scratch();
  write(join(root, "site/docs/guide.md"), "# Guide\n");
  write(join(root, "site/docs/README.md"));
  write(join(root, "site/empty/sub/x.txt"));
  write(join(root, "other/notes.md"));
  write(join(root, "loose/free.md"));
  write(join(root, "site/report.pdf"));
  symlinkSync(join(root, "other"), join(root, "site/linked-other"));
  const site: Project = { id: "s", name: "Site", folders: [folder("f1", join(root, "site"))], addedAt: 0, lastOpenedAt: null };
  const other: Project = { id: "o", name: "Other", folders: [folder("f2", join(root, "other"))], addedAt: 0, lastOpenedAt: null };
  const c = context([site, other]);

  const project = { id: "o", name: "Other" };
  assert.deepEqual(answerPaths(c, [join(root, "other/notes")]), { kind: "file", path: join(root, "other/notes.md"), project, file: at("f2", "notes.md") });
  assert.deepEqual(answerPaths(c, [join(root, "loose/free.md")]), { kind: "file", path: join(root, "loose/free.md"), project: null, file: null });
  assert.deepEqual(answerPaths(c, [join(root, "site/report.pdf")]), { kind: "other", path: join(root, "site/report.pdf") });
  assert.deepEqual(answerPaths(c, [join(root, "site/docs")]).kind, "file");
  assert.deepEqual(answerPaths(c, [join(root, "site/empty")]), { kind: "folder", path: join(root, "site/empty"), project: { id: "s", name: "Site" }, file: at("f1", "empty") });
  assert.deepEqual(answerPaths(c, [join(root, "nope.md"), join(root, "site/docs/guide.md")]).kind, "file");
  assert.deepEqual(answerPaths(c, [join(root, "nope.md")]), { kind: "missing", looked: join(root, "nope.md") });

  write(
    join(root, "site/docs/index.md"),
    [
      "[g](guide.md#guide) [[guide]] [o](../../other/notes.md) [l](../linked-other/notes.md)",
      "[free](../../loose/free.md) [pdf](../report.pdf) [gone](missing.md) [[Nobody]]",
      "`[[code]]` [web](https://example.com) [here](#top) [gone heading](guide.md#nope) [lost](#nowhere)",
      "## Top",
    ].join("\n"),
  );
  const listed = await fileLinks(c, join(root, "site/docs/index.md"), false);
  assert.ok("links" in listed);
  assert.deepEqual(
    listed.links.map((l) => [l.line, l.href, l.kind, l.project]),
    [
      [1, "[[guide]]", "file", null],
      [1, "guide.md#guide", "file", null],
      [1, "../../other/notes.md", "project", "Other"],
      [1, "../linked-other/notes.md", "file", null],
      [2, "[[Nobody]]", "broken", null],
      [2, "../../loose/free.md", "outside", null],
      [2, "../report.pdf", "other", null],
      [2, "missing.md", "broken", null],
      [3, "https://example.com", "web", null],
      [3, "#top", "here", null],
      [3, "guide.md#nope", "missing-heading", null],
      [3, "#nowhere", "missing-heading", null],
    ],
  );
  const from = await fileLinks(c, join(root, "site/docs/guide.md"), true);
  assert.ok("from" in from);
  assert.deepEqual(from.from.map((b) => [b.line, b.href]), [[1, "[[guide]]"], [1, "guide.md#guide"]]);

  const check = await checkLinks(c, site);
  assert.deepEqual(
    check.broken.map((b) => [b.line, b.href, b.kind, b.heading]),
    [
      [2, "[[Nobody]]", "missing-file", null],
      [2, "missing.md", "missing-file", null],
      [3, "guide.md#nope", "missing-heading", "nope"],
      [3, "#nowhere", "missing-heading", "nowhere"],
    ],
  );
  assert.equal(check.brokenCount, 4);
  assert.equal(check.broken[1]!.looked, join(root, "site/docs/missing.md"));
  assert.equal(check.broken[2]!.looked, join(root, "site/docs/guide.md"));
});

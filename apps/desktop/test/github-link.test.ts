import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { parseCommandLine, specOf, UsageError } from "../src/cli/parse";
import { inRepository, sourcesIn } from "../src/main/github/pictures";
import type { CliRequest } from "../src/shared/contract";
import { type GithubLink, isGithubLink, isRefName, readGithubLink, readPairs, writePairs } from "../src/shared/githubLink";

const read = (text: string, hosts: string[] = []): GithubLink => {
  const r = readGithubLink(text, hosts);
  assert.ok(r.ok, `${text}: ${r.ok ? "" : r.problem}`);
  return r.link;
};
const refused = (text: string, why: RegExp, hosts: string[] = []): void => {
  const r = readGithubLink(text, hosts);
  assert.ok(!r.ok, `${text} was taken`);
  assert.match(r.problem, why, text);
};
const guides = { host: "github.com", owner: "acme", repo: "guides" };

test("every way a repository is written is the same repository", () => {
  for (const text of ["https://github.com/acme/guides", "http://github.com/acme/guides/", "https://www.github.com/acme/guides.git", "github.com/acme/guides", "acme/guides", "  https://github.com/acme/guides?tab=readme-ov-file#usage  "]) {
    assert.deepEqual(read(text), { ...guides, kind: "repo", rest: [] }, text);
  }
  for (const text of ["git@github.com:acme/guides.git", "ssh://git@github.com/acme/guides", "ssh://git@github.com:22/acme/guides.git"]) {
    assert.deepEqual(read(text), { ...guides, kind: "repo", rest: [], sshHost: "github.com" }, text);
  }
  assert.equal(read("git@github-work:acme/guides.git").sshHost, "github-work");
});

test("folder and file links keep what follows, and the place in the file", () => {
  assert.deepEqual(read("https://github.com/acme/guides/tree/feature/docs/site"), { ...guides, kind: "tree", rest: ["feature", "docs", "site"] });
  assert.deepEqual(read("https://github.com/acme/guides/tree/feature%2Fdocs/site").rest, ["feature", "docs", "site"]);
  assert.deepEqual(read("https://github.com/acme/guides/blob/main/a%20b.md#L12-L20"), { ...guides, kind: "blob", rest: ["main", "a b.md"], target: { line: 12 } });
  assert.deepEqual(read("https://github.com/acme/guides/blob/main/a.md#build-order").target, { heading: "build-order" });
  assert.deepEqual(read("https://raw.githubusercontent.com/acme/guides/refs/heads/main/a.md").rest, ["main", "a.md"]);
  assert.equal(read("https://github.com/acme/guides/tree/").kind, "repo");
});

test("links that could do harm, or are not GitHub's, are refused with a reason that never repeats a login", () => {
  refused("", /Paste a link/);
  for (const text of ["--upload-pack=touch x", "-oProxyCommand=x", "file:///etc", "ext::sh -c id", "javascript:alert(1)", "https://", "a b"]) refused(text, /./);
  refused("https://github.com/--upload-pack=x/repo", /owner/);
  refused("https://github.com/-acme/guides", /owner/);
  refused("https://github.com/acme/..", /repository|owner/);
  refused("git@-oProxyCommand=x:acme/guides", /./);
  // The address itself takes ".." away; written inside one part it is refused.
  refused("https://github.com/acme/guides/tree/main/%2e%2e/%2e%2e/etc", /./);
  refused("https://github.com/acme/guides/tree/main/..%2f..%2fetc", /path/);
  refused("https://github.com/acme/guides/tree/main/.git/hooks", /path/);
  refused("https://github.com/acme/guides/blob/main/a%0ab.md", /path/);
  refused("https://github.com/acme/guides/blob/main/%zz", /%/);
  refused("https://github.com:8443/acme/guides", /./);
  refused("https://github.com.evil.example/acme/guides", /not GitHub/);
  refused("https://gist.github.com/acme/123", /Gists/);
  refused("https://github.com/acme", /no repository/);
  refused("https://github.com/acme/guides/issues/3", /no files/);
  refused("https://git.example.com/acme/guides", /settings set github\.hosts git\.example\.com/);
  assert.equal(read("https://git.example.com/acme/guides", ["git.example.com"]).host, "git.example.com");
  for (const text of ["https://sam:s3cret@github.com/acme/guides", "https://s3cret@github.com/acme/guides", "ssh://git:s3cret@github.com/acme/guides"]) {
    const r = readGithubLink(text);
    assert.ok(!r.ok && !r.problem.includes("s3cret"), text);
  }
});

test("only a link to GitHub is taken from what was pasted", () => {
  for (const text of ["https://github.com/acme/guides", "git@github.com:acme/guides.git"]) assert.equal(isGithubLink(text), true, text);
  // Plain text that happens to look like owner/repo is not one.
  for (const text of ["and/or", "see https://github.com/acme/guides please", "https://example.com/a/b", "", "https://github.com/acme/guides\nhttps://github.com/acme/other"]) assert.equal(isGithubLink(text), false, text);
});

test("names of branches that git could take for something else are refused", () => {
  for (const name of ["main", "feature/docs", "v1.0", "Ümlaut"]) assert.equal(isRefName(name), true, name);
  for (const name of ["", "-x", "--force", "a..b", "a b", "a:b", "a^", "a~1", "@{1}", "@", "a.lock", "/a", "a/", ".a", "a\\b", "a*", "a\nb"]) assert.equal(isRefName(name), false, JSON.stringify(name));
});

test("accounts per owner survive being written and read", () => {
  assert.equal(writePairs(readPairs("Garden = home, acme=work,, =x, y=")), "acme=work, garden=home");
  // A name every object has is only a name here.
  assert.deepEqual(Object.keys(readPairs("constructor=x")), ["constructor"]);
  assert.equal(readPairs("a=b").toString, undefined);
});

test("the pictures a document uses, wherever they are in the repository", () => {
  const text = ['![a](../img/a.png "A") and ![b](<b c.png>)', "[![c](/c.svg)](x)", "[d]: ./d.gif", '<img width="3" src="e.webp">', "<source srcset='f.png 1x, g.png 2x'>"].join("\n\n");
  assert.deepEqual(sourcesIn(text).sort(), ["../img/a.png", "./d.gif", "/c.svg", "b c.png", "e.webp", "f.png", "g.png"]);
  assert.equal(inRepository("../img/a.png", "docs/x.md"), "img/a.png");
  assert.equal(inRepository("/c.svg?raw=true", "docs/x.md"), "c.svg");
  assert.equal(inRepository("a%20b.png", "docs/x.md"), "docs/a b.png");
  for (const src of ["../../a.png", "https://example.com/a.png", "//example.com/a.png", "data:image/png,x", "../.git/a.png", "%zz.png"]) assert.equal(inRepository(src, "docs/x.md"), null, src);
});

// ── The command line ────────────────────────────────────────────────────

const parse = (...argv: string[]) => parseCommandLine(argv) as { kind: string; command: string; request: CliRequest };
const wrong = (pattern: RegExp, ...argv: string[]): void => assert.throws(() => parseCommandLine(argv), (e) => e instanceof UsageError && pattern.test(e.message), argv.join(" "));

test("folder add, folder remove and project add take links as they are", () => {
  const link = "https://github.com/acme/guides/tree/main/docs";
  assert.deepEqual(parse("folder", "add", link, "--project", "site").request, { cmd: "folder.get", project: "site", link });
  assert.deepEqual(parse("folder", "add", link, "--project", "site", "--account", "work").request, { cmd: "folder.get", project: "site", link, account: "work" });
  assert.deepEqual(parse("folder", "remove", link, "--project", "site").request, { cmd: "folder.remove", project: "site", path: link });
  assert.deepEqual(parse("project", "add", link, "./notes", "--no-open").request, { cmd: "project.add", paths: [join(process.cwd(), "notes")], links: [link], open: false, background: false });
  wrong(/--account is for links/, "folder", "add", "./notes", "--account", "work");
  wrong(/--account is for links/, "project", "add", "./notes", "--account", "work");
});

test("owner/repo is a link only when there is no such folder", () => {
  const owner = mkdtempSync(join(process.cwd(), "acme-"));
  mkdirSync(join(owner, "guides"));
  const name = basename(owner);
  try {
    assert.deepEqual(parse("folder", "add", `${name}/guides`, "--project", "site").request, { cmd: "folder.add", project: "site", path: join(owner, "guides") });
    assert.deepEqual(parse("folder", "add", `${name}/other`, "--project", "site").request, { cmd: "folder.get", project: "site", link: `${name}/other` });
  } finally {
    rmSync(owner, { recursive: true });
  }
});

test("github commands", () => {
  assert.deepEqual(parse("github", "update", "site", "--folder", "guides/docs").request, { cmd: "github.update", project: "site", folder: "guides/docs" });
  assert.deepEqual(parse("github", "list").request, { cmd: "github.list" });
  assert.deepEqual(parse("github", "use", "acme", "work").request, { cmd: "github.use", owner: "acme", account: "work" });
  assert.deepEqual(parse("github", "forget", "acme").request, { cmd: "github.forget", owner: "acme" });
});

test("what is said while waiting names the repository, never a login in the link", () => {
  const waiting = (link: string): string | undefined => {
    const { command, request } = parse("folder", "add", link, "--project", "site");
    return specOf(command)!.waiting!(request);
  };
  assert.equal(waiting("https://github.com/acme/guides/tree/main/docs"), "Getting acme/guides from GitHub…");
  assert.equal(waiting("https://sam:s3cret@github.com/acme/guides"), "Getting it from GitHub…");
});

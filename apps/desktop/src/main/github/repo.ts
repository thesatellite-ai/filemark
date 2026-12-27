import { lstat, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { GithubSource } from "../../shared/contract";
import { type GithubLink, isRefName, repoName } from "../../shared/githubLink";
import { UserError } from "../errors";
import { type Asked, type Git, gitFailed, lastWords, netFailure, type Route } from "./git";
import { picturesOf } from "./pictures";

/**
 * One copy of a repository on this disk: how its files get there, whether they
 * were changed, and how they are brought up to date.
 *
 * Two refs of Filemark's own say where the copy stands: `new` is what was
 * fetched last, `base` what was put on disk last. HEAD is always one of them,
 * unless the user made a commit.
 */

const NEW = "refs/filemark/new";
const BASE = "refs/filemark/base";
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
/** Left by a git that was stopped; no step of ours takes this long. */
const OLD_LOCK_MS = 15 * 60_000;

/** Tells how far the work is; `percent` when git says it. */
export type Progress = (step: string, percent: number | null) => void;

export interface Work {
  signal?: AbortSignal;
  progress?: Progress;
  /** Runs a step that writes files somebody may be looking at, and is told which it wrote. */
  writing?(write: () => Promise<string[]>): Promise<void>;
}

const writing = (work: Work, write: () => Promise<string[]>): Promise<unknown> => (work.writing ? work.writing(write) : write());

/** Files that differ from git's right after Filemark wrote them, because the
 *  disk can't hold two names that only differ in capitals. Not edits. */
export type Collisions = Record<string, string>;

const pathInRepo = (s: Pick<GithubSource, "dir" | "file">): string => [s.dir, s.file].filter(Boolean).join("/");

/** Makes an empty repository that can't run anything. */
export async function prepare(git: Git, dir: string, work: Work = {}): Promise<void> {
  await git.local(dir, ["init", "--quiet", "--template="], work);
  // No Git LFS, no other filters, no changed line ends: files as they are stored.
  await info(dir, "attributes", "* -filter -ident -working-tree-encoding -text\n");
  await git.local(dir, ["config", "core.symlinks", "false"], work);
}

async function info(dir: string, name: string, text: string): Promise<void> {
  await mkdir(join(dir, ".git", "info"), { recursive: true });
  await writeFile(join(dir, ".git", "info", name), text);
}

export type Refs = Map<string, string>;

/** Asks the host for the default branch and the named refs. */
export async function askRefs(git: Git, dir: string, source: Pick<GithubSource, "host" | "owner" | "repo">, route: Route, names: string[], o: Asked): Promise<{ ok: true; refs: Refs; head: string | null } | { ok: false; err: string }> {
  const { code, out, err } = await git.remote(dir, source.host, route, ["ls-remote", "--symref", "--", git.url(route, source), "HEAD", ...names], o);
  if (code !== 0) return { ok: false, err };
  const refs: Refs = new Map();
  let head: string | null = null;
  for (const line of out.split("\n")) {
    const [value, name] = line.split("\t");
    if (!value || !name) continue;
    if (value.startsWith("ref: ")) {
      if (name === "HEAD") head = value.slice(5);
      // Git matches the end of a name, so only exact ones count.
    } else if (SHA.test(value) && (name === "HEAD" || names.includes(name))) refs.set(name, value);
  }
  return { ok: true, refs, head };
}

/** The names a link's branch can have: "a/b/c" is branch a, a/b or a/b/c. */
export function candidates(rest: readonly string[]): string[] {
  const out: string[] = [];
  for (let n = Math.min(rest.length, 20); n > 0; n--) {
    const name = rest.slice(0, n).join("/");
    if (isRefName(name)) out.push(name);
  }
  return out;
}

export const refsFor = (rest: readonly string[]): string[] => candidates(rest).flatMap((c) => [`refs/heads/${c}`, `refs/tags/${c}`]);

export interface Found extends Pick<GithubSource, "ref" | "refKind"> {
  /** What is left of the link: the path in the repository. */
  path: string[];
}

/** Where the branch ends and the path starts, from what the host has. */
export function findRef(link: GithubLink, refs: Refs, head: string | null): Found {
  const name = repoName(link);
  const main = (path: string[]): Found => {
    if (head?.startsWith("refs/heads/") && isRefName(head.slice(11))) return { ref: head.slice(11), refKind: "branch", path };
    const sha = refs.get("HEAD");
    if (sha) return { ref: sha, refKind: "commit", path };
    throw new UserError("not_found", `${name} is empty: it has no files yet.`);
  };
  if (link.rest.length === 0) return main([]);
  const names = candidates(link.rest);
  const at = (ref: string, refKind: GithubSource["refKind"]): Found => ({ ref, refKind, path: link.rest.slice(ref.split("/").length) });
  const branch = names.find((c) => refs.has(`refs/heads/${c}`));
  if (branch) return at(branch, "branch");
  const tag = names.find((c) => refs.has(`refs/tags/${c}`));
  if (tag) return at(tag, "tag");
  const first = link.rest[0]!;
  if (SHA.test(first)) return at(first, "commit");
  if (first === "HEAD") return main(link.rest.slice(1));
  if (/^[0-9a-f]{7,39}$/.test(first)) throw new UserError("not_found", `${name} has no branch or tag called ${first}. For a commit, use a link with all 40 characters of it (press y on the GitHub page).`);
  throw new UserError("not_found", `${name} has no branch or tag called ${first}.`);
}

const refToFetch = (s: Pick<GithubSource, "ref" | "refKind">): string => (s.refKind === "commit" ? s.ref : `refs/${s.refKind === "tag" ? "tags" : "heads"}/${s.ref}`);

const percentOf = (text: string): number | null => {
  const all = [...text.matchAll(/(Receiving objects|Updating files|Resolving deltas):\s+(\d{1,3})%/g)];
  const last = all.at(-1);
  return last && last[1] !== "Resolving deltas" ? Number(last[2]) : null;
};

const telling = (work: Work, step: string): Asked => {
  work.progress?.(step, null);
  let shown = -1;
  return {
    signal: work.signal,
    onText: (text) => {
      const percent = percentOf(text);
      if (percent !== null && percent !== shown) work.progress?.(step, (shown = percent));
    },
  };
};

type Version = Pick<GithubSource, "host" | "owner" | "repo" | "ref" | "refKind">;

/** `part`: without the files' contents, only what is where. */
async function fetchCommit(git: Git, dir: string, source: Version, route: Route, part: boolean, step: string, work: Work): Promise<void> {
  await git.local(dir, ["config", "remote.origin.url", git.url(route, source)], work);
  if (part) {
    // Git must know that contents are missing on purpose.
    await git.local(dir, ["config", "remote.origin.promisor", "true"], work);
    await git.local(dir, ["config", "remote.origin.partialclonefilter", "blob:none"], work);
  }
  const args = ["fetch", "--depth", "1", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--progress", "--force", ...(part ? ["--filter=blob:none"] : []), "--", "origin", `+${refToFetch(source)}:${NEW}`];
  const { code, err } = await git.remote(dir, source.host, route, args, telling(work, step));
  if (code !== 0) throw fetchFailed(source, err);
}

/** Fetches the newest commit, and the files the copy needs, but changes no file on disk. */
async function fetchNew(git: Git, dir: string, source: GithubSource, route: Route, work: Work): Promise<void> {
  const part = pathInRepo(source) !== "";
  await fetchCommit(git, dir, source, route, part, `Getting ${repoName(source)}`, work);
  if (part) {
    await requirePart(git, dir, source, work);
    await fetchBlobs(git, dir, source, route, await blobs(git, dir, NEW, [pathInRepo(source), ...(await shownNow(git, dir, work))], work), work);
  }
}

/** What is on disk now. A picture from outside the folder can have a newer version too. */
async function shownNow(git: Git, dir: string, work: Work): Promise<string[]> {
  if ((await commitOf(git, dir)) === null) return [];
  const out = await git.local(dir, ["ls-files", "-t", "-z"], { signal: work.signal });
  return out.split("\0").flatMap((l) => (l.startsWith("H ") ? [l.slice(2)] : []));
}

function fetchFailed(source: Version, err: string): UserError {
  if (/couldn't find remote ref|not our ref|unadvertised object/i.test(err)) return new UserError("not_found", `${repoName(source)} has no ${source.refKind} ${source.ref}.`);
  const kind = netFailure(err);
  if (kind === "offline") return new UserError("offline", `GitHub could not be reached.\n${lastWords(err)}`);
  if (kind === "refused") return new UserError("no_access", `${source.host} refused access to ${repoName(source)}.\n${lastWords(err)}`);
  return gitFailed(["fetch"], err);
}

interface TreeEntry {
  mode: string;
  sha: string;
  path: string;
}

/** Files of a commit; `at` names files and folders, none means all. */
async function tree(git: Git, dir: string, commit: string, at: string[], recursive: boolean, work: Work): Promise<TreeEntry[]> {
  const out: TreeEntry[] = [];
  // In parts, since a command line has a limit.
  for (let i = 0; i < Math.max(at.length, 1); i += 200) {
    const text = await git.local(dir, ["ls-tree", "-z", "--full-tree", ...(recursive ? ["-r"] : []), commit, ...(at.length ? ["--", ...at.slice(i, i + 200)] : [])], { signal: work.signal });
    for (const line of text.split("\0")) {
      const m = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(line);
      if (m) out.push({ mode: m[1]!, sha: m[2]!, path: m[3]! });
    }
  }
  return out;
}

const FILE_MODES = new Set(["100644", "100755"]);
const FOLDER = "040000";

/** Is there a folder or file where the link says? */
async function kindOf(git: Git, dir: string, path: string, work: Work): Promise<"folder" | "file" | "link" | "submodule" | null> {
  const entry = (await tree(git, dir, NEW, [path], false, work)).find((e) => e.path === path);
  if (!entry) return null;
  if (entry.mode === FOLDER) return "folder";
  if (FILE_MODES.has(entry.mode)) return "file";
  return entry.mode === "160000" ? "submodule" : "link";
}

async function requirePart(git: Git, dir: string, source: GithubSource, work: Work): Promise<void> {
  const path = pathInRepo(source);
  const kind = await kindOf(git, dir, path, work);
  const where = `${repoName(source)} (${source.refKind} ${shortRef(source)})`;
  if (kind === (source.file ? "file" : "folder")) return;
  if (kind === "submodule") throw new UserError("not_supported", `${path} in ${where} is another repository (a submodule). Add that repository instead.`);
  if (kind === "link") throw new UserError("not_supported", `${path} in ${where} is a symbolic link. Use the link of what it points to.`);
  throw new UserError("not_found", `${where} has no ${source.file ? "file" : "folder"} ${path}.`);
}

export const shortRef = (s: Pick<GithubSource, "ref" | "refKind">): string => (s.refKind === "commit" ? s.ref.slice(0, 7) : s.ref);

async function blobs(git: Git, dir: string, commit: string, paths: string[], work: Work): Promise<Set<string>> {
  if (paths.length === 0) return new Set();
  return new Set((await tree(git, dir, commit, paths, true, work)).filter((e) => e.mode !== "160000").map((e) => e.sha));
}

/** Gets the named contents in one go, before any file is written, so writing
 *  them needs neither the network nor a login. */
async function fetchBlobs(git: Git, dir: string, source: GithubSource, route: Route, wanted: Set<string>, work: Work): Promise<void> {
  const missing = wanted.size ? await missingOf(git, dir, wanted, work) : [];
  if (missing.length === 0) return;
  const args = ["-c", "fetch.negotiationAlgorithm=noop", "fetch", "--no-tags", "--no-write-fetch-head", "--recurse-submodules=no", "--filter=blob:none", "--progress", "--stdin", "--", "origin"];
  const { code, err } = await git.remote(dir, source.host, route, args, { ...telling(work, `Getting ${missing.length} ${missing.length === 1 ? "file" : "files"}`), input: `${missing.join("\n")}\n` });
  if (code !== 0) throw fetchFailed(source, err);
}

async function missingOf(git: Git, dir: string, wanted: Set<string>, work: Work): Promise<string[]> {
  // Told not to fetch them, git prints the ones it does not have.
  const { code, out } = await git.try(dir, ["cat-file", "--batch-check"], { signal: work.signal, input: `${[...wanted].join("\n")}\n` });
  if (code !== 0) return [...wanted];
  return out.split("\n").flatMap((l) => (l.endsWith(" missing") ? [l.split(" ")[0]!] : []));
}

/** Only these files and folders of the repository are put on disk. */
async function showOnly(git: Git, dir: string, paths: string[], folder: string | null, work: Work): Promise<void> {
  const escaped = (path: string): string => path.replace(/[\\*?[]/g, "\\$&").replace(/ $/, "\\ ");
  const lines = paths.map((path) => `/${escaped(path)}${path === folder ? "/" : ""}`);
  await git.local(dir, ["config", "core.sparseCheckout", "true"], work);
  await git.local(dir, ["config", "core.sparseCheckoutCone", "false"], work);
  await info(dir, "sparse-checkout", `${lines.join("\n")}\n`);
}

const commitAt = async (git: Git, dir: string, ref: string): Promise<string | null> => {
  const { code, out } = await git.try(dir, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  return code === 0 ? out.trim() : null;
};

export const commitOf = (git: Git, dir: string): Promise<string | null> => commitAt(git, dir, "HEAD");

/** Writes what was fetched to disk. Git itself refuses to write over a file
 *  that was changed or that it does not know. */
async function writeFiles(git: Git, dir: string, force: boolean, work: Work): Promise<void> {
  // From here to the end it is not stopped half way: this is quick, and local.
  work.progress?.("Writing the files", null);
  await rmOldLock(dir);
  await writing(work, async () => {
    const before = await commitOf(git, dir);
    const { code, err } = await git.try(dir, ["checkout", "--detach", "--quiet", "--no-overwrite-ignore", ...(force ? ["--force"] : []), NEW, "--"]);
    if (code !== 0) throw /would be overwritten|not uptodate|untracked working tree/i.test(err) ? new Edited() : gitFailed(["checkout"], err);
    await git.local(dir, ["update-ref", BASE, NEW]);
    return before ? (await git.local(dir, ["diff", "--name-only", "--no-renames", "--no-ext-diff", "-z", before, NEW, "--"])).split("\0").filter(Boolean) : [];
  });
}

class Edited extends Error {}

async function rmOldLock(dir: string): Promise<void> {
  const lock = join(dir, ".git", "index.lock");
  const s = await stat(lock).catch(() => null);
  if (s && Date.now() - s.mtimeMs > OLD_LOCK_MS) await rm(lock, { force: true });
}

/** Pictures the shown documents use from other parts of the repository. Gives the ones that are new here. */
async function addPictures(git: Git, dir: string, source: GithubSource, route: Route, work: Work): Promise<string[]> {
  const scope = pathInRepo(source);
  if (!scope) return [];
  const inScope = (path: string): boolean => path === scope || path.startsWith(`${scope}/`);
  const docs = (await tree(git, dir, "HEAD", [scope], true, work)).filter((e) => FILE_MODES.has(e.mode));
  const wanted = (await picturesOf(dir, docs.map((d) => d.path))).filter((path) => !inScope(path));
  const there = wanted.length ? (await tree(git, dir, "HEAD", wanted, false, work)).filter((e) => FILE_MODES.has(e.mode)) : [];
  await fetchBlobs(git, dir, source, route, new Set(there.map((e) => e.sha)), work);
  await showOnly(git, dir, [scope, ...there.map((e) => e.path).sort()], source.file ? null : scope, work);
  await rmOldLock(dir);
  const before = new Set(await shownNow(git, dir, {}));
  let added: string[] = [];
  await writing(work, async () => {
    await git.local(dir, ["sparse-checkout", "reapply"]);
    const now = new Set(await shownNow(git, dir, {}));
    added = [...now].filter((path) => !before.has(path));
    return [...added, ...[...before].filter((path) => !now.has(path))];
  });
  return added;
}

export interface Copied {
  commit: string;
  collisions: Collisions;
  /** False when the pictures from outside the folder could not be fetched; tried again at the next update. */
  pictures: boolean;
}

/** `asWritten`: what differed right after the files were written. Getting the
 *  pictures can take a while, and what somebody changes meanwhile is an edit. */
async function finish(git: Git, dir: string, source: GithubSource, route: Route, asWritten: Collisions, work: Work): Promise<Copied> {
  let pictures = true;
  let added = new Set<string>();
  try {
    added = new Set(await addPictures(git, dir, source, route, work));
  } catch (err) {
    if (work.signal?.aborted) throw err;
    pictures = false;
  }
  const now = Object.entries(await differences(git, dir));
  const collisions = Object.fromEntries(now.filter(([path, state]) => added.has(path) || asWritten[path] === state));
  return { commit: (await commitOf(git, dir))!, collisions, pictures };
}

/** The first time: `dir` was made by `prepare`. */
export async function copy(git: Git, dir: string, source: GithubSource, route: Route, work: Work): Promise<Copied> {
  await fetchNew(git, dir, source, route, work);
  const path = pathInRepo(source);
  if (path) await showOnly(git, dir, [path], source.file ? null : path, work);
  await writeFiles(git, dir, false, work);
  return finish(git, dir, source, route, await differences(git, dir), work);
}

/** A tree link can point to a file and the other way round, as on GitHub: the
 *  link says one, the repository has the other. Needs the commit, so it is asked after a fetch. */
export async function partOf(git: Git, dir: string, source: Version, route: Route, path: string[], work: Work): Promise<Pick<GithubSource, "dir" | "file">> {
  if (path.length === 0) return { dir: "" };
  const whole = path.join("/");
  await fetchCommit(git, dir, source, route, true, `Looking for ${whole}`, work);
  if ((await kindOf(git, dir, whole, work)) === "file") return { dir: path.slice(0, -1).join("/"), file: path.at(-1)! };
  await requirePart(git, dir, { kind: "github", ...source, dir: whole }, work);
  return { dir: whole };
}

// ── Edits ───────────────────────────────────────────────────────────────

/** What differs from git's own files, and its state: "size:mtime", or "" when gone. */
async function differences(git: Git, dir: string): Promise<Collisions> {
  const out = await git.local(dir, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignored=matching"]);
  const found: Collisions = Object.create(null) as Collisions;
  for (const entry of out.split("\0")) {
    const path = entry.slice(3);
    // Finder writes these by itself.
    if (!path || path.split("/").at(-1) === ".DS_Store") continue;
    const s = await lstat(join(dir, path)).catch(() => null);
    found[path] = s ? `${s.size}:${s.mtimeMs}` : "";
  }
  return found;
}

export interface Edits {
  /** Files that were changed, made or deleted. */
  files: string[];
  /** Commits, branches or stashes that are only here. */
  history: boolean;
}

/** `typed`: files with text in a window that is not saved yet. */
export async function editsIn(git: Git, dir: string, collisions: Collisions, typed: string[] = []): Promise<Edits> {
  const now = await differences(git, dir);
  const files = [...new Set([...Object.keys(now).filter((path) => collisions[path] !== now[path]), ...typed])];
  const refs = (await git.local(dir, ["for-each-ref", "--format=%(refname)"])).split("\n").filter((r) => r && !r.startsWith("refs/filemark/") && !r.startsWith("refs/remotes/"));
  const head = await commitOf(git, dir);
  const own = [await commitAt(git, dir, BASE), await commitAt(git, dir, NEW)];
  return { files, history: refs.length > 0 || !head || !own.includes(head) };
}

export const hasEdits = (e: Edits): boolean => e.files.length > 0 || e.history;

/** Which of these paths the shown commit has, also when they were not copied. */
export async function inCommit(git: Git, dir: string, paths: string[]): Promise<Set<string>> {
  if (!paths.length || !(await commitOf(git, dir))) return new Set();
  return new Set((await tree(git, dir, "HEAD", paths, false, {})).map((e) => e.path));
}

// ── Updates ─────────────────────────────────────────────────────────────

export type Update = { state: "updated" | "current"; copied: Copied } | { state: "edited"; edits: Edits };

/** `remote`: what the host says the branch is at now. */
export async function update(git: Git, dir: string, source: GithubSource, route: Route, remote: string, last: Pick<Copied, "collisions" | "pictures">, typed: () => string[], work: Work): Promise<Update> {
  const raw = await git.try(dir, ["rev-parse", "--verify", "--quiet", BASE]);
  const same = raw.code === 0 && raw.out.trim() === remote;
  if (same && last.pictures) return { state: "current", copied: { ...last, commit: (await commitOf(git, dir))! } };
  const before = await editsIn(git, dir, last.collisions, typed());
  if (hasEdits(before)) return { state: "edited", edits: before };
  let asWritten = last.collisions;
  if (!same) {
    await fetchNew(git, dir, source, route, work);
    // Looked at again: getting the files can take minutes, and the user may have typed meanwhile.
    const edits = await editsIn(git, dir, last.collisions, typed());
    if (hasEdits(edits)) return { state: "edited", edits };
    if (work.signal?.aborted) throw new UserError("canceled", "Canceled.");
    try {
      await writeFiles(git, dir, Object.keys(last.collisions).length > 0, { writing: work.writing });
      asWritten = await differences(git, dir);
    } catch (err) {
      if (!(err instanceof Edited)) throw err;
      return { state: "edited", edits: await editsIn(git, dir, last.collisions, typed()) };
    }
  }
  return { state: same ? "current" : "updated", copied: await finish(git, dir, source, route, asWritten, work) };
}

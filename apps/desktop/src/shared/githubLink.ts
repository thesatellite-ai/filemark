/**
 * Reads a link to GitHub: a repository, a folder or a file in it. Shared by
 * the windows, the command line and the main process, so all three agree on
 * what a link is. Pure: no disk, no network.
 *
 * What comes out is safe to hand to git: every part passed a strict pattern,
 * so none can be an option, leave its folder or name another host.
 */

export const GITHUB = "github.com";

export interface GithubLink {
  host: string;
  owner: string;
  repo: string;
  /** "tree" and "blob" as GitHub writes them: a folder and a file. */
  kind: "repo" | "tree" | "blob";
  /** What follows tree/ or blob/: the branch, then the path. Only GitHub knows
   *  where one ends and the other starts, since a branch can have "/" in it. */
  rest: string[];
  /** A place in the file: from #L12 or #a-heading. */
  target?: { line: number } | { heading: string };
  /** The host as an SSH address named it, which may be an alias from ~/.ssh/config. */
  sshHost?: string;
}

/** What a link can be read as. `problem` says why it can't be used, never with
 *  the link itself, which may hold a password. */
export type ReadLink = { ok: true; link: GithubLink } | { ok: false; problem: string };

const HOST = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const OWNER = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const REPO = /^[A-Za-z0-9._-]{1,100}$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

const no = (problem: string): ReadLink => ({ ok: false, problem });

export const isHost = (text: string): boolean => HOST.test(text) && text.length <= 253 && !text.includes("..");
/** An owner on github.com, or HOST/OWNER for another host. */
export const isOwner = (text: string): boolean => {
  const [owner, host, ...more] = text.split("/").reverse();
  return more.length === 0 && OWNER.test(owner!) && (host === undefined || isHost(host.toLowerCase()));
};
export const isAccount = (text: string): boolean => OWNER.test(text);

/** A name git takes for a branch or tag, and that can't be read as an option. */
export function isRefName(name: string): boolean {
  return (
    name.length > 0 &&
    name.length <= 250 &&
    // eslint-disable-next-line no-control-regex
    !/[\u0000-\u0020\u007f~^:?*[\\]/.test(name) &&
    !name.startsWith("-") &&
    !name.includes("..") &&
    !name.includes("@{") &&
    name !== "@" &&
    !name.endsWith(".") &&
    name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"))
  );
}

/** A folder or file inside a repository, as path parts. Git's own folder never. */
const isPathPart = (part: string): boolean => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git" && !part.includes("/") && !part.includes("\\") && !CONTROL.test(part);

/** Written as a link (an address or an SSH address), whatever it points to. */
export const isLinkText = (text: string): boolean => /^\s*(https?:\/\/|ssh:\/\/|(www\.)?github\.com\/|[\w.-]+@[\w.-]+:)/i.test(text);

/** Written as owner/repo. A folder can be called that too, so callers look for one first. */
export const isShortName = (text: string): boolean => {
  const parts = text.trim().split("/");
  return parts.length === 2 && OWNER.test(parts[0]!) && REPO.test(parts[1]!) && !/^\.+$/.test(parts[1]!);
};

/** A link to a GitHub host: what paste and drop react to. */
export function isGithubLink(text: string, hosts: readonly string[] = []): boolean {
  const line = text.trim();
  return !/\s/.test(line) && isLinkText(line) && readGithubLink(line, hosts).ok;
}

const PAGES = "Use the address of the repository, of a folder (…/tree/…) or of a file (…/blob/…).";

/** `hosts`: GitHub Enterprise hosts the settings allow, next to github.com. */
export function readGithubLink(text: string, hosts: readonly string[] = []): ReadLink {
  const line = text.trim();
  if (!line) return no("Paste a link to a GitHub repository, folder or file.");
  if (line.length > 2000 || CONTROL.test(line)) return no("This is not a link to GitHub.");
  // git@host:owner/repo.git, where host can be an alias of ~/.ssh/config.
  const scp = /^([\w.-]+)@([\w.-]+):(?!\/\/)\/?(.*)$/.exec(line);
  if (scp) return sshLink(scp[2]!, scp[3]!);
  if (/^ssh:\/\//i.test(line)) {
    const m = /^ssh:\/\/(?:([^@/]*)@)?([\w.-]+)(?::\d+)?\/(.*)$/i.exec(line);
    if (!m || m[1]?.includes(":")) return no("This SSH address can't be used. Write it as git@github.com:OWNER/REPO.git");
    return sshLink(m[2]!, m[3]!);
  }
  if (isShortName(line)) {
    const [owner, repo] = line.split("/") as [string, string];
    return repository({ host: GITHUB, owner, repo, kind: "repo", rest: [] });
  }
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(line) ? line : `https://${line}`);
  } catch {
    return no("This is not a link to GitHub.");
  }
  if (url.username || url.password) return no("This link has a login in it. Remove the part before the @: Filemark uses the accounts signed in with gh, or your git login.");
  let host = url.hostname.toLowerCase();
  let parts: string[];
  try {
    parts = url.pathname.split("/").filter((p, i, all) => p !== "" || (i > 0 && i < all.length - 1)).map((p) => decodeURIComponent(p));
  } catch {
    return no("This link is not written right: it has a % that means nothing.");
  }
  if (host === "raw.githubusercontent.com") {
    // OWNER/REPO/refs/heads/BRANCH/FILE, or without refs/heads.
    host = GITHUB;
    if (parts.length < 4) return no(`This is not a link to a file. ${PAGES}`);
    parts = [parts[0]!, parts[1]!, "blob", ...parts.slice(2)];
  }
  if (host === `www.${GITHUB}`) host = GITHUB;
  if (host === "gist.github.com") return no("Gists can't be added. Use a link to a repository.");
  if (url.port || (host !== GITHUB && !hosts.includes(host))) {
    return no(
      isHost(host)
        ? `${host} is not GitHub. If it is your company's GitHub, allow it first: filemark settings set github.hosts ${host}`
        : "This is not a link to GitHub.",
    );
  }
  const [owner, repo, page, ...rest] = parts;
  if (!owner || !repo) return no("This link has no repository in it. It needs an owner and a name: https://github.com/OWNER/REPO");
  const link: GithubLink = { host, owner, repo, kind: "repo", rest: [] };
  if (page === undefined) return repository(link);
  if (page === "tree" || page === "blob" || page === "raw" || page === "blame") {
    if (rest[0] === "refs" && (rest[1] === "heads" || rest[1] === "tags")) rest.splice(0, 2);
    link.kind = page === "tree" ? "tree" : "blob";
    // "feature%2Fdocs" is the branch feature/docs.
    link.rest = rest.flatMap((part) => part.split("/"));
    if (rest.length === 0) return page === "tree" ? repository({ ...link, kind: "repo" }) : no(`This is not a link to a file. ${PAGES}`);
    if (link.kind === "blob") {
      const target = placeOf(url.hash);
      if (target) link.target = target;
    }
    return repository(link);
  }
  return no(`This page of a repository has no files to read. ${PAGES}`);
}

function sshLink(host: string, path: string): ReadLink {
  const name = host.toLowerCase();
  const parts = path.split("/").filter(Boolean);
  if (!isHost(name) || parts.length !== 2) return no("This SSH address can't be used. Write it as git@github.com:OWNER/REPO.git");
  // The real host is looked up in the SSH settings before anything is sent.
  return repository({ host: name, owner: parts[0]!, repo: parts[1]!, kind: "repo", rest: [], sshHost: host });
}

function repository(link: GithubLink): ReadLink {
  const repo = link.repo.replace(/\.git$/i, "");
  if (!OWNER.test(link.owner)) return no("The owner in this link is not a name GitHub allows.");
  if (!REPO.test(repo) || /^\.+$/.test(repo)) return no("The repository in this link is not a name GitHub allows.");
  if (!link.rest.every(isPathPart)) return no("The path in this link can't be used.");
  return { ok: true, link: { ...link, repo } };
}

function placeOf(hash: string): GithubLink["target"] {
  const line = /^#L(\d{1,9})(?:C\d+)?(?:-L\d+(?:C\d+)?)?$/.exec(hash);
  if (line) return { line: Math.max(1, Number(line[1])) };
  if (hash.length < 2) return undefined;
  try {
    const heading = decodeURIComponent(hash.slice(1));
    return CONTROL.test(heading) ? undefined : { heading };
  } catch {
    return undefined;
  }
}

/** "acme/guides", with the host in front when it is not github.com. */
export const repoName = (r: { host: string; owner: string; repo: string }): string => `${r.host === GITHUB ? "" : `${r.host}/`}${r.owner}/${r.repo}`;

// ── The two settings that are more than one value ───────────────────────

/** "acme=work, garden=home" as owner -> account. Wrong parts are left out;
 *  the settings refuse them before they are stored. */
export function readPairs(text: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const part of readNames(text)) {
    const at = part.indexOf("=");
    const key = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at > 0 && key && value) out[key.toLowerCase()] = value;
  }
  return out;
}

export const writePairs = (pairs: Record<string, string>): string =>
  Object.keys(pairs)
    .sort()
    .map((key) => `${key}=${pairs[key]}`)
    .join(", ");

export const readNames = (text: string): string[] => text.split(",").map((s) => s.trim()).filter(Boolean);

/** How `github.accounts` and the remembered accounts name an owner. */
export const ownerKey = (host: string, owner: string): string => (host === GITHUB ? owner : `${host}/${owner}`).toLowerCase();

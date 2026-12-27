import { existsSync } from "node:fs";
import { isShortName } from "../../shared/githubLink";
import type { GithubAccounts, GithubFolderInfo, GithubJobInfo, GithubUpdate } from "../../shared/requests/github";
import { folderKey, option, toPath, toProject } from "../args";
import { columns, refText, short } from "../render";
import type { CommandSpec } from "../spec";
import { NO_PROJECT } from "./core";

const PROJECT = { name: "PROJECT", summary: "A name, an id, or a path inside the project. Left out: every project.", optional: true } as const;
const FIELDS = "{folderId, project, repo, ref, refKind (branch, tag or commit), dir, url, path, commit, updatedAt, account, problem, edits, changed, busy}";
const ACCOUNTS_JSON = "{hosts: [{host, accounts: [{name, ok}]}], chosen: {owner: account}, remembered: {owner: account}, problem}";

const whenText = (at: number | null): string => (at ? new Date(at).toLocaleString() : "never");

function folderText(f: GithubFolderInfo): string {
  const lines = [
    `${f.project}: ${[f.repo, f.dir].filter(Boolean).join("/")}  ${refText(f)}${f.commit && f.refKind !== "commit" ? ` at ${f.commit}` : ""}`,
    `    ${short(f.path)}`,
    `    Updated ${whenText(f.updatedAt)}${f.account ? `, with ${f.account}` : ""}${f.busy ? "; updating now" : ""}`,
  ];
  if (f.changed) lines.push(`    ${f.changed === 1 ? "1 file differs" : `${f.changed} files differ`} from GitHub: changed here. An update never writes over them.`);
  if (f.problem) lines.push(...f.problem.split("\n").map((l) => `    ${l}`));
  return lines.join("\n");
}

const updateText = (u: GithubUpdate): string => `${u.project}: ${u.message}`;

function accountsText(a: GithubAccounts): string {
  const lines: string[] = [];
  for (const { host, accounts } of a.hosts) {
    lines.push(`${host}: ${accounts.length ? accounts.map((x) => `${x.name}${x.ok ? "" : " (its login does not work any more: gh auth login)"}`).join(", ") : "no account signed in with gh"}`);
  }
  if (a.problem) lines.push(a.problem);
  const rows = (pairs: Record<string, string>): string => columns(Object.entries(pairs).map(([owner, account]) => [`  ${owner}`, account]));
  if (Object.keys(a.chosen).length) lines.push("Set by you, the only account tried for the owner:", rows(a.chosen));
  if (Object.keys(a.remembered).length) lines.push("Worked last time, so tried first:", rows(a.remembered));
  return lines.join("\n");
}

const JOBS_JSON = "{id, project, title, link, step, percent (or null), error (or null)}";
const JOB = { name: "JOB", summary: "Its number in github jobs, or its id." } as const;

const jobsText = (jobs: GithubJobInfo[]): string =>
  jobs.length
    ? jobs.map((j, i) => `${i + 1}. ${j.project}: ${j.title}\n   ${j.error === null ? `${j.step}${j.percent === null ? "" : `, ${j.percent}%`}` : `Failed: ${j.error}`}`).join("\n")
    : "Nothing is being added.";

export const githubCommands: CommandSpec[] = [
  {
    name: "github list",
    runs: "reads",
    summary: "List the folders that come from GitHub, with their branch and last update",
    args: [PROJECT],
    details: ["To add one: filemark folder add LINK, or filemark project add LINK"],
    output: `Repository, branch, place on disk, last update and what is wrong with it. --json: [${FIELDS}]. problem says why the last update did not happen; edits is the number of files you changed, when that is why; changed is how many files differ from GitHub's version now (changed, added or deleted here), null when git can't tell.`,
    errors: [NO_PROJECT],
    examples: ["filemark github list", "filemark github list site --json"],
    request: (typed) => ({ cmd: "github.list", ...(typed.args[0] !== undefined && { project: toProject(typed.args[0]) }) }),
    render: (list: GithubFolderInfo[]) => (list.length ? list.map(folderText).join("\n") : "No folder comes from GitHub. Add one: filemark folder add https://github.com/OWNER/REPO"),
  },
  {
    name: "github update",
    runs: "starts",
    summary: "Bring folders from GitHub up to date",
    args: [PROJECT],
    options: { folder: { value: "FOLDER", summary: "Only this folder: its link, its path or its name in the sidebar. Needs PROJECT." } },
    details: [
      "Files you changed are never overwritten: a copy with changes of yours is not updated, and it says which files. A failed update leaves the files as they were.",
      "Projects also update by themselves when they open, at most every ten minutes. To turn that off: filemark settings set github.auto-update off",
    ],
    output: `One sentence per folder. --json: [{state, message, …}] with the fields of github list. state: updated, current (nothing new from GitHub; the message and changed say when files here differ from it), edited (left alone, you changed files), fixed (shown at one commit) or failed. The exit code is 0 in every case, so read state.`,
    errors: [NO_PROJECT, "The project has no such folder, or it is not from GitHub."],
    examples: ["filemark github update", "filemark github update site --json", "filemark github update site --folder https://github.com/acme/site/tree/main/docs"],
    request(typed) {
      const folder = option(typed, "folder");
      // "guides/docs" is how the sidebar calls a folder of a repository.
      const isName = folder !== undefined && isShortName(folder) && !existsSync(toPath(folder));
      const project = typed.args[0] !== undefined || folder !== undefined ? { project: toProject(typed.args[0]) } : {};
      return { cmd: "github.update", ...project, ...(folder !== undefined && { folder: isName ? folder : folderKey(folder) }) };
    },
    waiting: () => "Asking GitHub…",
    render: (list: GithubUpdate[]) => (list.length ? list.map(updateText).join("\n") : "No folder comes from GitHub."),
  },
  {
    name: "github jobs",
    runs: "reads",
    summary: "List the links a window is adding now, and those that failed",
    args: [PROJECT],
    details: ["For links added in a window. filemark folder add LINK waits for its own link and says how it went."],
    output: `One per link: how far it is, or why it failed. --json: [${JOBS_JSON}].`,
    errors: [NO_PROJECT],
    examples: ["filemark github jobs", "filemark github jobs site --json"],
    request: (typed) => ({ cmd: "github.jobs", ...(typed.args[0] !== undefined && { project: toProject(typed.args[0]) }) }),
    render: jobsText,
  },
  {
    name: "github retry",
    runs: "starts",
    summary: "Try a link that failed in a window once more",
    args: [JOB],
    output: `What is being added now. --json: {jobs: [${JOBS_JSON}]}.`,
    errors: ["There is no such link, or it has not failed."],
    examples: ["filemark github retry 1", "filemark github retry 1 --json"],
    request: (typed) => ({ cmd: "github.job", job: typed.args[0]!, action: "retry" }),
    render: (r: { jobs: GithubJobInfo[] }) => jobsText(r.jobs),
  },
  {
    name: "github cancel",
    runs: "starts",
    summary: "Stop adding a link, or take a failed one off the window",
    args: [JOB],
    details: ["What was fetched so far is deleted. Folders you have are not touched."],
    output: `What is being added now; one that is stopping can still be in it for a moment. --json: {jobs: [${JOBS_JSON}]}.`,
    errors: ["There is no such link."],
    examples: ["filemark github cancel 1", "filemark github cancel 1 --json"],
    request: (typed) => ({ cmd: "github.job", job: typed.args[0]!, action: "cancel" }),
    render: (r: { jobs: GithubJobInfo[] }) => jobsText(r.jobs),
  },
  {
    name: "github accounts",
    runs: "reads",
    summary: "Show the GitHub accounts Filemark can use, and which it uses for whom",
    details: [
      "They are the ones signed in with the gh command. Filemark stores no password or token, and never changes gh or git. To add one: gh auth login",
      "Without an account set for an owner, a repository is tried with no login, the account that worked last time, your other accounts, your git login and SSH.",
    ],
    output: `Accounts per host, those set for an owner, and those that worked last time. --json: ${ACCOUNTS_JSON}. Names only, never a token.`,
    examples: ["filemark github accounts", "filemark github accounts --json"],
    request: () => ({ cmd: "github.accounts" }),
    render: accountsText,
  },
  {
    name: "github use",
    runs: "starts",
    summary: "Always use one account for an owner's repositories",
    args: [
      { name: "OWNER", summary: "A person or organization: the first name in a link. HOST/OWNER for another host than github.com." },
      { name: "ACCOUNT", summary: "The name of an account signed in with gh." },
    ],
    details: ["It is the setting github.accounts. For one link only: filemark folder add LINK --account NAME"],
    output: `The accounts, as github accounts prints them. --json: ${ACCOUNTS_JSON}.`,
    errors: ["OWNER or ACCOUNT is not a name GitHub allows."],
    examples: ["filemark github use acme work", "filemark github use git.example.com/team work"],
    request: (typed) => ({ cmd: "github.use", owner: typed.args[0]!, account: typed.args[1]! }),
    render: accountsText,
  },
  {
    name: "github forget",
    runs: "starts",
    summary: "Forget the account of an owner, so every account is tried again",
    args: [{ name: "OWNER", summary: "As github accounts lists it." }],
    details: ["Folders you have keep the way that works for them. Your accounts are not touched."],
    output: "Whether there was one, and the accounts. --json: the same as github accounts, with forgot.",
    examples: ["filemark github forget acme", "filemark github forget acme --json"],
    request: (typed) => ({ cmd: "github.forget", owner: typed.args[0]! }),
    render: (a: GithubAccounts & { forgot: boolean }) => `${a.forgot ? "Forgotten." : "There was no account for this owner."}\n${accountsText(a)}`,
  },
];

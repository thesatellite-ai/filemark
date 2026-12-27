/** What a folder from GitHub shows of itself. Never holds a token. */
export interface GithubFolderInfo {
  folderId: string;
  project: string;
  /** "acme/guides", with the host in front when it is not github.com. */
  repo: string;
  /** Branch, tag or full commit. */
  ref: string;
  refKind: "branch" | "tag" | "commit";
  /** The folder of the repository it shows; "" for all of it. */
  dir: string;
  /** Its page on GitHub. */
  url: string;
  path: string;
  /** Short commit shown now. */
  commit: string | null;
  /** When GitHub was last asked and answered, in ms. */
  updatedAt: number | null;
  /** How it was reached: "no login", an account's name, "your git login" or "SSH". */
  account: string | null;
  /** Why the last update did not happen; null when it is up to date. */
  problem: string | null;
  /** Files changed in the copy, when that is what stopped the update. */
  edits: number;
  /** Files that differ from GitHub's version now (changed, added or deleted here), from git status; null when it can't be asked. */
  changed?: number | null;
  busy: boolean;
}

export type GithubUpdateState = "updated" | "current" | "edited" | "fixed" | "failed";

export interface GithubUpdate extends GithubFolderInfo {
  state: GithubUpdateState;
  /** One sentence for the person. */
  message: string;
}

/** A link being added to the window's project. */
export interface GithubJob {
  id: string;
  /** "acme/guides · docs" */
  title: string;
  /** What it does now. */
  step: string;
  percent: number | null;
  /** Set when it failed: it then waits for Try again or Dismiss. */
  error: string | null;
}

/** The same for the command line. */
export interface GithubJobInfo extends GithubJob {
  project: string;
  link: string;
}

export interface GithubState {
  folders: GithubFolderInfo[];
  jobs: GithubJob[];
}

export interface GithubAccounts {
  /** Hosts looked at, with the accounts gh is signed in with. */
  hosts: { host: string; accounts: { name: string; ok: boolean }[] }[];
  /** Owner -> account, from the setting. */
  chosen: Record<string, string>;
  /** Owner -> what worked last time. */
  remembered: Record<string, string>;
  /** Set when gh is not on this Mac or could not answer. */
  problem: string | null;
}

/** CLI -> main. */
export type GithubRequest =
  | { cmd: "github.list"; project?: string }
  | { cmd: "github.update"; project?: string; folder?: string }
  /** Links being added in windows, and those that failed. */
  | { cmd: "github.jobs"; project?: string }
  | { cmd: "github.job"; job: string; action: "retry" | "cancel" }
  | { cmd: "github.accounts" }
  | { cmd: "github.use"; owner: string; account: string }
  | { cmd: "github.forget"; owner: string };

/** A window's calls, always about its own project. */
export type GithubCall =
  | { cmd: "state" }
  /** What a link is, before anything is fetched. */
  | { cmd: "read"; link: string }
  | { cmd: "add"; link: string; account?: string }
  | { cmd: "retry"; job: string }
  /** Stops a job, or takes a failed one off the screen. */
  | { cmd: "cancel"; job: string }
  | { cmd: "update"; folderId?: string }
  | { cmd: "accounts" };

export interface GithubCallAnswer {
  state: GithubState;
  read: { ok: true; title: string; what: string } | { ok: false; problem: string };
  add: null;
  retry: null;
  cancel: null;
  update: GithubUpdate[];
  accounts: GithubAccounts;
}

/** Main -> window. */
export type GithubWindowEvent = { type: "github"; state: GithubState } | { type: "message"; text: string };

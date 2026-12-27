import { homedir } from "node:os";
import { UserError } from "../errors";
import { cleanEnv, run, type Ran } from "./run";
import { findGit, pathOf, type Tools } from "./tools";

/**
 * Runs git on a copy Filemark made. What is in a repository comes from
 * strangers, so nothing in it may run: no hooks, filters, submodules or
 * watcher programs. The user's own git settings are never used while files are
 * written, and never changed.
 */

/** How to ask GitHub. */
export type Route =
  | { kind: "none" }
  | { kind: "account"; name: string; token: string }
  | { kind: "git"; user: string; password: string }
  | { kind: "ssh"; host: string };

export interface GitOptions {
  tools: Tools;
  env?: NodeJS.ProcessEnv;
  /** Where a host is reached. Tests put their own server here. */
  base?(host: string): string;
}

export interface Asked {
  signal?: AbortSignal;
  input?: string;
  onText?(text: string): void;
}

const LOCAL_TIMEOUT_MS = 10 * 60_000;
const NET_TIMEOUT_MS = 60 * 60_000;
const ASK_TIMEOUT_MS = 60_000;

/** Read by the inline helper below; set for one process only. */
const USER_ENV = "FILEMARK_GIT_USER";
const PASSWORD_ENV = "FILEMARK_GIT_PASSWORD";
const HELPER = `!f() { test "$1" = get && printf 'username=%s\\npassword=%s\\n' "$${USER_ENV}" "$${PASSWORD_ENV}"; }; f`;

type Config = [string, string][];

const SAFE: Config = [
  ["core.hooksPath", "/dev/null"],
  ["core.fsmonitor", "false"],
  ["core.symlinks", "false"],
  ["core.autocrlf", "false"],
  ["core.attributesFile", "/dev/null"],
  ["core.excludesFile", "/dev/null"],
  ["core.protectHFS", "true"],
  ["core.protectNTFS", "true"],
  ["submodule.recurse", "false"],
  ["fetch.recurseSubmodules", "false"],
  ["gc.auto", "0"],
  ["maintenance.auto", "false"],
  ["advice.detachedHead", "false"],
  ["status.renames", "false"],
  // An empty value takes away every helper named before it.
  ["credential.helper", ""],
  ["protocol.allow", "never"],
];

/** Read from the user's settings for the network only: how to get out of their network. */
const NETWORK_KEYS = ["http.proxy", "http.sslcainfo", "http.sslcapath", "http.sslbackend"];

export class Git {
  private program: Promise<string> | null = null;
  private network: Promise<Config> | null = null;

  constructor(private readonly options: GitOptions) {}

  /** Throws a UserError when this Mac has no git. */
  ready(): Promise<string> {
    this.program ??= findGit(this.options.tools);
    // Looked for again next time: the user may install it meanwhile.
    this.program.catch(() => (this.program = null));
    return this.program;
  }

  private base(host: string): string {
    return this.options.base?.(host) ?? `https://${host}`;
  }

  /** Where the route finds a repository. Holds no login. */
  url(route: Route, r: { host: string; owner: string; repo: string }): string {
    return route.kind === "ssh" ? `git@${route.host}:${r.owner}/${r.repo}.git` : `${this.base(r.host)}/${r.owner}/${r.repo}.git`;
  }

  private env(dir: string | null, config: Config): Record<string, string> {
    const env: Record<string, string> = {
      ...cleanEnv(pathOf(this.options.tools), this.options.env),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_ASKPASS: "",
      SSH_ASKPASS: "",
      SSH_ASKPASS_REQUIRE: "never",
      GIT_LITERAL_PATHSPECS: "1",
      GIT_OPTIONAL_LOCKS: "0",
      GIT_NO_LAZY_FETCH: "1",
      GIT_CONFIG_COUNT: String(config.length),
      ...(dir !== null && { GIT_DIR: `${dir}/.git`, GIT_WORK_TREE: dir }),
    };
    config.forEach(([key, value], i) => {
      env[`GIT_CONFIG_KEY_${i}`] = key;
      env[`GIT_CONFIG_VALUE_${i}`] = value;
    });
    return env;
  }

  /** Without the network, whatever the repository asks for. */
  async try(dir: string, args: string[], o: Asked = {}): Promise<Ran> {
    return run(await this.ready(), args, { env: this.env(dir, SAFE), cwd: dir, timeoutMs: LOCAL_TIMEOUT_MS, ...o });
  }

  async local(dir: string, args: string[], o: Asked = {}): Promise<string> {
    const { code, out, err } = await this.try(dir, args, o);
    if (code !== 0) throw gitFailed(args, err);
    return out;
  }

  /** One step that talks to the repository's host, and to nothing else. */
  async remote(dir: string, host: string, route: Route, args: string[], o: Asked = {}): Promise<Ran> {
    const base = this.base(host);
    const config: Config = [...SAFE, ...(await this.userNetwork()), ["http.lowSpeedLimit", "500"], ["http.lowSpeedTime", "60"]];
    const extra: Record<string, string> = {};
    const secrets: string[] = [];
    if (route.kind === "ssh") {
      config.push(["protocol.ssh.allow", "always"]);
      extra.GIT_SSH_COMMAND = `${await this.sshCommand()} -oBatchMode=yes -oConnectTimeout=20`;
    } else {
      config.push([`protocol.${new URL(base).protocol.slice(0, -1)}.allow`, "always"]);
    }
    if (route.kind === "account" || route.kind === "git") {
      // Only for this host: a redirect to another one gets nothing.
      config.push([`credential.${base}.helper`, HELPER]);
      extra[USER_ENV] = route.kind === "account" ? "x-access-token" : route.user;
      extra[PASSWORD_ENV] = route.kind === "account" ? route.token : route.password;
      secrets.push(extra[PASSWORD_ENV]);
    }
    const slow = args[0] === "ls-remote" ? ASK_TIMEOUT_MS : NET_TIMEOUT_MS;
    return run(await this.ready(), args, { env: { ...this.env(dir, config), ...extra }, cwd: dir, timeoutMs: slow, secrets, ...o });
  }

  /** Asks the user's own git settings, which nothing else here does. */
  private async withUserSettings(args: string[], o: Asked = {}): Promise<Ran> {
    const env = this.env(null, []);
    delete env.GIT_CONFIG_NOSYSTEM;
    delete env.GIT_CONFIG_GLOBAL;
    // Its own settings only: not those of a repository around the home folder.
    env.GIT_CEILING_DIRECTORIES = "/";
    return run(await this.ready(), args, { env, cwd: this.options.env?.HOME ?? homedir(), timeoutMs: ASK_TIMEOUT_MS, ...o });
  }

  private userNetwork(): Promise<Config> {
    this.network ??= (async () => {
      const { out } = await this.withUserSettings(["config", "--includes", "--null", "--get-regexp", `^(${NETWORK_KEYS.join("|").replaceAll(".", "\\.")})$`]);
      return out.split("\0").flatMap((entry): Config => {
        const at = entry.indexOf("\n");
        return at > 0 ? [[entry.slice(0, at), entry.slice(at + 1)]] : [];
      });
    })();
    this.network.catch(() => (this.network = null));
    return this.network;
  }

  private async sshCommand(): Promise<string> {
    const { out } = await this.withUserSettings(["config", "--includes", "--get", "core.sshCommand"]);
    return out.trim() || "ssh";
  }

  /** The login the user's git has for a repository, or null. Nothing is stored
   *  or taken away: git is only asked what it has. */
  async credential(r: { host: string; owner: string; repo: string }, signal?: AbortSignal): Promise<Route | null> {
    const url = new URL(this.base(r.host));
    const input = `protocol=${url.protocol.slice(0, -1)}\nhost=${url.host}\npath=${r.owner}/${r.repo}.git\n\n`;
    const { code, out } = await this.withUserSettings(["credential", "fill"], { input, signal });
    if (code !== 0) return null;
    const read = (key: string): string => new RegExp(`^${key}=(.*)$`, "m").exec(out)?.[1] ?? "";
    const password = read("password");
    return password ? { kind: "git", user: read("username"), password } : null;
  }

  /** The real host behind a name of ~/.ssh/config. */
  async sshHost(name: string, signal?: AbortSignal): Promise<string> {
    const { code, out } = await run("ssh", ["-G", "--", name], { env: cleanEnv(pathOf(this.options.tools), this.options.env), signal, timeoutMs: ASK_TIMEOUT_MS });
    const host = /^hostname (\S+)$/im.exec(out)?.[1]?.toLowerCase();
    if (code !== 0 || !host) throw new UserError("invalid", `SSH does not know the host ${name}.`);
    // GitHub's address for networks that block port 22.
    return host === "ssh.github.com" ? "github.com" : host;
  }
}

export type NetFailure = "offline" | "refused" | "other";

/** What git's message means. Its words are fixed: the language is set to C. */
export function netFailure(err: string): NetFailure {
  if (/could not resolve (host|proxy)|failed to connect|couldn't connect|could not connect|connection (timed out|refused|reset|closed)|operation (timed out|too slow)|network is (unreachable|down)|no route to host|ssl|early eof|unexpected disconnect|the remote end hung up unexpectedly$|error: 5\d\d|http 5\d\d|recv failure|empty reply/i.test(err) && !/permission denied/i.test(err)) return "offline";
  if (/authentication failed|could not read (username|password)|terminal prompts disabled|repository not found|repository '[^']*' not found|error: 40[134]|http 40[134]|permission denied|saml|could not read from remote repository|host key verification failed|write access to repository not granted|access denied/i.test(err)) return "refused";
  return "other";
}

/** The line of git's message that says what went wrong. */
export const lastWords = (err: string): string =>
  err
    .split(/[\r\n]+/)
    .filter((l) => /^(fatal|error|remote):/i.test(l.trim()))
    .slice(-3)
    .join("\n")
    .trim() || err.trim().slice(-300);

export function gitFailed(args: string[], err: string): UserError {
  if (/no space left on device/i.test(err)) return new UserError("disk", "There is no room left on the disk.");
  return new UserError("internal", `git ${args[0]} failed.${err.trim() ? `\n${lastWords(err)}` : ""}`);
}

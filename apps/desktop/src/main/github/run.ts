import { spawn } from "node:child_process";
import { homedir } from "node:os";

/**
 * Starts git, gh and ssh. Never through a shell, never waiting for a person,
 * and never with a secret in an argument: a token goes only into the
 * environment of the one process that needs it.
 */

export interface RunOptions {
  env: Record<string, string>;
  cwd?: string;
  input?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  /** The program's messages as they come, for progress. */
  onText?(text: string): void;
  /** Taken out of everything the program says. */
  secrets?: readonly string[];
}

export interface Ran {
  code: number;
  out: string;
  /** What it said on stderr, without secrets. */
  err: string;
}

export class Canceled extends Error {
  constructor() {
    super("Canceled.");
  }
}

const MAX_OUT = 256 * 1024 * 1024;
const MAX_ERR = 64 * 1024;
const KILL_AFTER_MS = 3000;

/** Logins in addresses and anything that looks like a GitHub token. */
export function withoutSecrets(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) if (secret) out = out.replaceAll(secret, "[hidden]");
  return out.replace(/\/\/[^/@\s]+@/g, "//").replace(/\b(?:gh[a-z]_|github_pat_)\w+/g, "[hidden]");
}

/** What every program gets: who the user is and where to find programs, and
 *  nothing that could change what git does or make it write a trace. */
export function cleanEnv(path: string, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = { PATH: path, HOME: from.HOME ?? homedir(), LC_ALL: "C" };
  for (const name of ["USER", "LOGNAME", "TMPDIR", "SSH_AUTH_SOCK", "XDG_CONFIG_HOME", "GH_CONFIG_DIR", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "NO_PROXY", "no_proxy", "DBUS_SESSION_BUS_ADDRESS"]) {
    const value = from[name];
    if (value) env[name] = value;
  }
  return env;
}

export function run(program: string, args: string[], o: RunOptions): Promise<Ran> {
  return new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Canceled());
    // Its own group, so what git started (a fetch, ssh) ends with it.
    const child = spawn(program, args, { env: o.env, cwd: o.cwd, stdio: ["pipe", "pipe", "pipe"], detached: true });
    const out: Buffer[] = [];
    let size = 0;
    let err = "";
    let ended: "canceled" | "late" | "large" | null = null;
    let hard: NodeJS.Timeout | undefined;
    const kill = (signal: NodeJS.Signals): void => {
      try {
        if (child.pid) process.kill(-child.pid, signal);
      } catch {
        /* gone already */
      }
    };
    const end = (why: NonNullable<typeof ended>): void => {
      if (ended) return;
      ended = why;
      kill("SIGTERM");
      hard = setTimeout(() => kill("SIGKILL"), KILL_AFTER_MS);
    };
    const cancel = (): void => end("canceled");
    o.signal?.addEventListener("abort", cancel, { once: true });
    const timer = o.timeoutMs ? setTimeout(() => end("late"), o.timeoutMs) : undefined;
    const done = (): void => {
      clearTimeout(timer);
      clearTimeout(hard);
      o.signal?.removeEventListener("abort", cancel);
    };
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_OUT) return end("large");
      out.push(chunk);
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      err = (err + chunk).slice(-MAX_ERR);
      o.onText?.(chunk);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(o.input ?? "");
    child.on("error", (e) => {
      done();
      reject(new Error(withoutSecrets(e.message, o.secrets)));
    });
    child.on("close", (code) => {
      done();
      if (ended === "canceled") return reject(new Canceled());
      const said = withoutSecrets(err, o.secrets);
      if (ended === "large") return resolve({ code: 1, out: "", err: "The answer was too large." });
      resolve({ code: ended === "late" ? 1 : (code ?? 1), out: Buffer.concat(out).toString("utf8"), err: ended === "late" ? `${said}\nOperation timed out` : said });
    });
  });
}

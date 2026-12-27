import { cleanEnv, run, withoutSecrets } from "./run";
import { findGh, pathOf, type Tools } from "./tools";

/**
 * The accounts signed in with the gh command. Filemark only asks gh for their
 * names and, for one git process, for a token. It never switches or changes them.
 */

export interface GhAccount {
  name: string;
  /** False when gh says its login does not work any more. */
  ok: boolean;
}

const TIMEOUT_MS = 20_000;
const TOKEN = /^\S{8,}$/;

export const NO_GH = "The gh command is not on this Mac, so only public repositories, your git login and SSH work. Install it with: brew install gh";

export class Accounts {
  constructor(
    private readonly tools: Tools,
    private readonly from: NodeJS.ProcessEnv = process.env,
  ) {}

  get installed(): boolean {
    return findGh(this.tools) !== null;
  }

  private env(): Record<string, string> {
    return { ...cleanEnv(pathOf(this.tools), this.from), GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" };
  }

  async list(host: string, signal?: AbortSignal): Promise<{ accounts: GhAccount[]; problem: string | null }> {
    const gh = findGh(this.tools);
    if (!gh) return { accounts: [], problem: NO_GH };
    const options = { env: this.env(), signal, timeoutMs: TIMEOUT_MS };
    const json = await run(gh, ["auth", "status", "--hostname", host, "--json", "hosts"], options);
    const read = json.code === 0 ? fromJson(json.out, host) : null;
    if (read) return { accounts: read, problem: null };
    // A gh from before --json, which ends with an error when one login is bad.
    const text = await run(gh, ["auth", "status", "--hostname", host], options);
    return { accounts: fromText(`${text.out}\n${text.err}`), problem: null };
  }

  /** Null when gh has none for this account. Goes nowhere but to git's environment. */
  async token(host: string, name: string, signal?: AbortSignal): Promise<string | null> {
    const gh = findGh(this.tools);
    if (!gh) return null;
    const { code, out } = await run(gh, ["auth", "token", "--hostname", host, "--user", name], { env: this.env(), signal, timeoutMs: TIMEOUT_MS });
    const token = out.trim();
    return code === 0 && TOKEN.test(token) ? token : null;
  }
}

function fromJson(text: string, host: string): GhAccount[] | null {
  try {
    const { hosts } = JSON.parse(text) as { hosts?: Record<string, { login?: unknown; state?: unknown; active?: unknown }[]> };
    if (typeof hosts !== "object" || hosts === null) return null;
    const list = Object.hasOwn(hosts, host) && Array.isArray(hosts[host]) ? hosts[host] : [];
    // The active one first: it is the likeliest.
    return list
      .filter((a): a is { login: string; state?: unknown; active?: unknown } => typeof a.login === "string" && a.login !== "")
      .sort((a, b) => Number(b.active === true) - Number(a.active === true))
      .map((a) => ({ name: a.login, ok: a.state !== "error" }));
  } catch {
    return null;
  }
}

/** "✓ Logged in to github.com account NAME (keyring)" */
function fromText(text: string): GhAccount[] {
  const found = [...withoutSecrets(text).matchAll(/(Logged in|Failed to log in) to \S+ (?:account|as) (\S+)/g)];
  return found.map((m) => ({ name: m[2]!, ok: m[1] === "Logged in" }));
}

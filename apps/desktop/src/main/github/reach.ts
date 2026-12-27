import type { GithubSource } from "../../shared/contract";
import { ownerKey, repoName } from "../../shared/githubLink";
import type { CliErrorCode } from "../../shared/contract";
import { UserError } from "../errors";
import { type Accounts, NO_GH } from "./accounts";
import { type Git, lastWords, netFailure, type Route } from "./git";
import { askRefs, type Refs } from "./repo";

/**
 * Finds a way to a repository that works, with several accounts on one Mac:
 * tries them one by one and says which it was.
 */

/** How a copy was reached, as it is stored: never more than a name. */
export type Via = "none" | "git" | "ssh" | `account:${string}`;

export const viaOf = (route: Route): Via => (route.kind === "account" ? `account:${route.name}` : route.kind);

export const viaText = (via: string): string | null => {
  if (via === "none") return "no login";
  if (via === "git") return "your git login";
  if (via === "ssh") return "SSH";
  return via.startsWith("account:") ? via.slice(8) : null;
};

export interface Wish {
  /** The only account to try, from the setting or --account. */
  account?: string;
  /** What worked for this copy before. */
  known?: string;
  /** The account that worked for this owner before. */
  remembered?: string;
}

export interface Reached {
  route: Route;
  refs: Refs;
  head: string | null;
}

type Repository = Pick<GithubSource, "host" | "owner" | "repo" | "ssh">;

export async function reach(git: Git, accounts: Accounts, dir: string, r: Repository, names: string[], wish: Wish, signal?: AbortSignal): Promise<Reached> {
  const tried: string[] = [];
  const said: string[] = [];
  const seen = new Set<Via>();
  for await (const via of order(accounts, r, wish, signal)) {
    if (seen.has(via)) continue;
    seen.add(via);
    const route = await routeOf(git, accounts, r, via, signal);
    if (!route) {
      if (via.startsWith("account:")) tried.push(`${viaText(via)} (gh has no working login for it)`);
      continue;
    }
    const answer = await askRefs(git, dir, r, route, names, { signal });
    if (answer.ok) return { route, refs: answer.refs, head: answer.head };
    const why = netFailure(answer.err);
    // SSH can be blocked where the web works, so only the web decides.
    if (why === "offline" && route.kind !== "ssh") throw new UserError("offline", `${r.host} could not be reached. Is there a connection?\n${lastWords(answer.err)}`);
    tried.push(viaText(via)!);
    if (why === "other" || /saml|sso/i.test(answer.err)) said.push(lastWords(answer.err));
  }
  throw new UserError("no_access" satisfies CliErrorCode, noAccess(accounts, r, wish, tried, said));
}

async function* order(accounts: Accounts, r: Repository, wish: Wish, signal?: AbortSignal): AsyncGenerator<Via> {
  if (wish.account !== undefined) {
    yield `account:${wish.account}`;
    yield "none";
    return;
  }
  if (wish.known && viaText(wish.known)) yield wish.known as Via;
  if (r.ssh !== undefined) yield "ssh";
  yield "none";
  if (wish.remembered) yield `account:${wish.remembered}`;
  for (const { name, ok } of (await accounts.list(r.host, signal)).accounts) if (ok) yield `account:${name}`;
  yield "git";
  yield "ssh";
}

async function routeOf(git: Git, accounts: Accounts, r: Repository, via: Via, signal?: AbortSignal): Promise<Route | null> {
  if (via === "none") return { kind: "none" };
  if (via === "ssh") return { kind: "ssh", host: r.ssh ?? r.host };
  if (via === "git") return git.credential(r, signal);
  const name = via.slice(8);
  const token = await accounts.token(r.host, name, signal);
  return token ? { kind: "account", name, token } : null;
}

function noAccess(accounts: Accounts, r: Repository, wish: Wish, tried: string[], said: string[]): string {
  const lines = [`No access to ${repoName(r)}, or there is no such repository. Tried: ${tried.join(", ")}.`];
  if (said.length) lines.push(...new Set(said));
  if (said.some((s) => /saml|sso/i.test(s))) lines.push("This organization wants single sign-on: allow it for your gh login on GitHub, or sign in again with: gh auth refresh");
  if (wish.account !== undefined) lines.push(`Only the account ${wish.account} was used, as you chose. To try every account, leave out --account and run: filemark github forget ${ownerKey(r.host, r.owner)}`);
  else if (!accounts.installed) lines.push(NO_GH);
  else lines.push(`If it is private, sign in with an account that can see it: gh auth login${r.host === "github.com" ? "" : ` --hostname ${r.host}`}`);
  return lines.join("\n");
}

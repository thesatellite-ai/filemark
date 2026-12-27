import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { CliErrorCode } from "../shared/contract";
import { isLinkText, isShortName } from "../shared/githubLink";
import type { Typed } from "./spec";

/** The command was typed wrong. `command` is the one it was about, if known. */
export class UsageError extends Error {
  command = "";
}

/** A command the command line answers itself could not do it (a guide that is
 *  not there). Printed like an answer from the app: exit code 1. */
export class CommandFailed extends Error {
  constructor(
    readonly code: CliErrorCode,
    message: string,
  ) {
    super(message);
  }
}

let shownCwd: string | undefined;

/** The folder as the shell shows it. Node reports the real one, which would turn
 *  a folder reached through a link into a path the user never typed. Worked out
 *  on first use, because the app's Help page loads these files too. */
export function cwd(): string {
  if (shownCwd !== undefined) return shownCwd;
  const shown = process.env.PWD;
  try {
    if (shown && isAbsolute(shown) && realpathSync(shown) === realpathSync(process.cwd())) return (shownCwd = shown);
  } catch {
    /* fall through */
  }
  return (shownCwd = process.cwd());
}

/** The app has its own working folder, so paths are made absolute here. */
export function toPath(path: string): string {
  return resolve(cwd(), path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);
}

/** A folder is named by a path, by its name in the sidebar, or by its link when it is from GitHub. */
export const folderKey = (key: string): string => (isLinkText(key) ? key : key.includes("/") || key.startsWith(".") || key.startsWith("~") ? toPath(key) : key);

/** A link to GitHub: an address, or owner/repo when there is no such folder here. */
export const isGithub = (arg: string): boolean => isLinkText(arg) || (isShortName(arg) && !existsSync(toPath(arg)));

/** A name or id stays as it is. Anything that looks like a path becomes one.
 *  Left out, it is the project of the folder you are in. */
export function toProject(key: string | undefined): string {
  if (key === undefined) return cwd();
  return key.includes("/") || key === "." || key === ".." || key === "~" ? toPath(key) : key;
}

/** "PLAN.md:12" means line 12, unless a file really has that name. */
export function splitLine(arg: string): { path: string; line?: number } {
  const match = /^(.+):(\d+)$/.exec(arg);
  if (!match || existsSync(toPath(arg))) return { path: toPath(arg) };
  const line = Number(match[2]);
  if (line < 1) throw new UsageError("Lines start at 1.");
  return { path: toPath(match[1]!), line };
}

/** The value of an option that takes one. */
export function option(typed: Typed, name: string): string | undefined {
  const value = typed.options[name];
  return Array.isArray(value) ? value.at(-1) : typeof value === "string" ? value : undefined;
}

/** Every value of an option that can be given more than once. */
export function options(typed: Typed, name: string): string[] {
  const value = typed.options[name];
  return Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
}

export const flag = (typed: Typed, name: string): boolean => typed.options[name] === true;

/** A whole number of at least `min`, or a UsageError that names the option. */
export function wholeNumber(value: string, what: string, min = 1): number {
  const n = Number(value);
  if (!/^-?\d+$/.test(value.trim()) || n < min) throw new UsageError(`${what} must be a whole number, ${min} or more.`);
  return n;
}

import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { CliRequest } from "../shared/contract";
import { commandHelp, HELP, overview } from "./help";

/** The command was typed wrong. `command` is the one it was about, if known. */
export class UsageError extends Error {
  command = "";
}

const DEFAULT_LIMIT = 50;

const OPTIONS = {
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean" },
  background: { type: "boolean" },
  "no-open": { type: "boolean" },
  name: { type: "string" },
  heading: { type: "string" },
  project: { type: "string" },
  limit: { type: "string" },
} as const;

type Values = { json?: boolean; help?: boolean; background?: boolean; "no-open"?: boolean; name?: string; heading?: string; project?: string; limit?: string };

const ALLOWED: Record<string, (keyof Values)[]> = {
  open: ["heading", "background"],
  search: ["project", "limit"],
  "project add": ["name", "no-open", "background"],
  "project open": ["background"],
  "folder add": ["project"],
  "folder remove": ["project"],
};

/** The folder as the shell shows it. Node reports the real one, which would turn
 *  a folder reached through a link into a path the user never typed. */
const cwd = ((): string => {
  const shown = process.env.PWD;
  try {
    if (shown && isAbsolute(shown) && realpathSync(shown) === realpathSync(process.cwd())) return shown;
  } catch {
    /* fall through */
  }
  return process.cwd();
})();

/** The app has its own working folder, so paths are made absolute here. */
function toPath(path: string): string {
  return resolve(cwd, path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path);
}

/** A name or id stays as it is. Anything that looks like a path becomes one. */
function toProject(key: string | undefined): string {
  if (key === undefined) return cwd;
  return key.includes("/") || key === "." || key === ".." || key === "~" ? toPath(key) : key;
}

function count(args: string[], min: number, max: number): void {
  if (args.length < min) throw new UsageError("Something is missing.");
  if (args.length > max) throw new UsageError(`Did not expect "${args[max]}".`);
}

function toRequest(name: string, args: string[], v: Values): CliRequest {
  const background = v.background ?? false;
  switch (name) {
    case "status":
      count(args, 0, 0);
      return { cmd: "status" };
    case "open": {
      count(args, 1, 1);
      const { path, line } = splitLine(args[0]!);
      if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
        if (v.heading !== undefined) throw new UsageError("--heading needs a file, not a folder.");
        return { cmd: "project.add", paths: [path], open: true, background };
      }
      if (line !== undefined && v.heading !== undefined) throw new UsageError("Use a line or --heading, not both.");
      const target = { ...(line !== undefined && { line }), ...(v.heading !== undefined && { heading: v.heading }) };
      return { cmd: "file.open", path, target, background };
    }
    case "search": {
      count(args, 1, 1);
      const limit = v.limit === undefined ? DEFAULT_LIMIT : Number(v.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new UsageError("--limit must be a whole number, 1 or more.");
      return { cmd: "search", project: toProject(v.project), query: args[0]!, limit };
    }
    case "files":
      count(args, 0, 1);
      return { cmd: "file.list", project: toProject(args[0]) };
    case "project list":
      count(args, 0, 0);
      return { cmd: "project.list" };
    case "project add":
      if (args.length === 0 && !v.name?.trim()) throw new UsageError("Give a folder, or a name with --name.");
      return {
        cmd: "project.add",
        paths: args.map(toPath),
        ...(v.name !== undefined && { name: v.name }),
        open: !v["no-open"],
        background,
      };
    case "project open":
      count(args, 0, 1);
      return { cmd: "project.open", project: toProject(args[0]), background };
    case "project close":
      count(args, 0, 1);
      return { cmd: "project.close", project: toProject(args[0]) };
    case "project rename":
      count(args, 2, 2);
      return { cmd: "project.rename", project: toProject(args[0]), name: args[1]! };
    case "project remove":
      // Always named: forgetting "the project I am in" by accident is too easy.
      count(args, 1, 1);
      return { cmd: "project.remove", project: toProject(args[0]) };
    case "folder add":
      count(args, 1, 1);
      return { cmd: "folder.add", project: toProject(v.project), path: toPath(args[0]!) };
    case "folder remove":
      count(args, 1, 1);
      return { cmd: "folder.remove", project: toProject(v.project), path: toPath(args[0]!) };
    case "tab list":
      count(args, 0, 1);
      return { cmd: "tab.list", project: toProject(args[0]) };
    case "tab close":
      count(args, 1, 1);
      return { cmd: "tab.close", path: toPath(args[0]!) };
    default:
      throw new UsageError(`Unknown command "${name}".`);
  }
}

/** "PLAN.md:12" means line 12, unless a file really has that name. */
function splitLine(arg: string): { path: string; line?: number } {
  const match = /^(.+):(\d+)$/.exec(arg);
  if (!match || existsSync(toPath(arg))) return { path: toPath(arg) };
  const line = Number(match[2]);
  if (line < 1) throw new UsageError("Lines start at 1.");
  return { path: toPath(match[1]!), line };
}

/** What a command line asks for: a text to print, or work for the app. */
export type Parsed = { kind: "text"; text: string } | { kind: "request"; command: string; request: CliRequest };

const text = (value: string): Parsed => ({ kind: "text", text: value });

/** Turns the typed words into one of these, or throws a UsageError. */
export function parseCommandLine(argv: string[]): Parsed {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }
  const { version, ...values } = parsed.values;
  const words = parsed.positionals;
  if (words[0] === "help") {
    words.shift();
    values.help = true;
  }
  // A command is one word ("open") or two ("project add").
  const pair = words.slice(0, 2).join(" ");
  const isCommand = (name: string): boolean => Object.hasOwn(HELP, name);
  const command = isCommand(pair) ? pair : (words[0] ?? "");
  const known = isCommand(command);
  if (version && !command) return text(__VERSION__);
  const group = Object.keys(HELP).filter((k) => k.startsWith(`${command} `));
  if (!command || (values.help && !known)) return text(group.length ? group.map(commandHelp).join("\n\n") : overview());
  if (!known) {
    throw new UsageError(group.length ? `"${command}" needs one of: ${group.map((g) => g.split(" ")[1]).join(", ")}.` : `Unknown command "${command}".`);
  }
  if (values.help) return text(commandHelp(command));
  try {
    const { json: _, ...options } = { ...values, ...(version && { version }) };
    for (const option of Object.keys(options)) {
      if (!ALLOWED[command]?.includes(option as keyof Values)) throw new UsageError(`"${command}" has no option --${option}.`);
    }
    return { kind: "request", command, request: toRequest(command, words.slice(command.split(" ").length), values) };
  } catch (err) {
    if (err instanceof UsageError) err.command = command;
    throw err;
  }
}

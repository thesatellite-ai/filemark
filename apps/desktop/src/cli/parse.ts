import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import type { CliRequest } from "../shared/contract";
import { didYouMean } from "../shared/nearest";
import { UsageError } from "./args";
import { allCommands as COMMANDS, PROJECT_AS_OPTION } from "./commands";
import { commandData, commandHelp, overview } from "./help";
import type { CommandSpec, Runs, Typed } from "./spec";

export { UsageError } from "./args";

const byName = new Map(COMMANDS.map((s) => [s.name, s]));

export const specOf = (name: string): CommandSpec | undefined => byName.get(name);

/** Every option of every command, so the words can be split once. An option has
 *  the same kind (on/off or with a value) in every command; a test checks that. */
const OPTIONS: ParseArgsOptionsConfig = {
  json: { type: "boolean" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean" },
};
for (const spec of COMMANDS) {
  for (const [name, o] of Object.entries(spec.options ?? {})) {
    OPTIONS[name] ??= o.value ? { type: "string", multiple: true } : { type: "boolean" };
  }
}

/** What a command line asks for: a text to print, data the command line has
 *  itself, or work for the app. */
export type Parsed =
  | { kind: "text"; text: string }
  | { kind: "data"; command: string; data: unknown }
  | { kind: "request"; command: string; request: CliRequest; runs: Runs };

const text = (value: string): Parsed => ({ kind: "text", text: value });

function checkArgs(spec: CommandSpec, args: string[]): void {
  const list = spec.args ?? [];
  const min = list.filter((a) => !a.optional).length;
  const max = list.at(-1)?.many ? Infinity : list.length;
  if (args.length < min) throw new UsageError(`Something is missing: ${list[args.length]!.name}.`);
  if (args.length > max) {
    const extra = args[max]!;
    // "search text Site": the project of these commands is an option.
    const hint = spec.options?.project && spec.options.project !== PROJECT_AS_OPTION ? ` To name a project: --project ${/\s/.test(extra) ? `"${extra}"` : extra}` : "";
    throw new UsageError(`Did not expect "${extra}".${hint}`);
  }
}

/** Moves --project to the place of the word PROJECT, so the command reads it there. */
function placeProject(spec: CommandSpec, typed: Typed): void {
  if (spec.options?.project !== PROJECT_AS_OPTION || typeof typed.options.project !== "string") return;
  const list = spec.args!;
  const at = list.findIndex((a) => a.name === "PROJECT");
  if (typed.args.length >= list.length) throw new UsageError(`The project is given twice: as "${typed.args[at]}" and with --project "${typed.options.project}". Give it once.`);
  typed.args.splice(at, 0, typed.options.project);
  delete typed.options.project;
}

/** The command the words name, one word ("open") or two ("project add"). */
function specIn(words: string[]): CommandSpec | undefined {
  const rest = words[0] === "help" ? words.slice(1) : words;
  return byName.get(rest.slice(0, 2).join(" ")) ?? (rest[0] ? byName.get(rest[0]) : undefined);
}

/** An option no command has. The hint names only options of the typed
 *  command, and only close ones; the usage line printed after it lists the rest. */
function unknownOption(unknown: string, argv: string[]): UsageError {
  const { positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: false });
  const spec = specIn(positionals);
  const own = ["json", "help", ...Object.keys(spec?.options ?? { version: true })].map((o) => `--${o}`);
  const err = new UsageError(spec ? `"${spec.name}" has no option ${unknown}.${didYouMean(unknown, own)}` : `Unknown option ${unknown}.${didYouMean(unknown, own)}`);
  if (spec) err.command = spec.name;
  return err;
}

/** Turns the typed words into one of these, or throws a UsageError. */
export function parseCommandLine(argv: string[]): Parsed {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    const unknown = /Unknown option '(-[^']+)'/.exec((err as Error).message)?.[1];
    if (!unknown) throw new UsageError((err as Error).message);
    throw unknownOption(unknown, argv);
  }
  const { version, help: wantsHelp, json, ...options } = parsed.values;
  const words = parsed.positionals;
  let help = wantsHelp === true;
  if (words[0] === "help") {
    words.shift();
    help = true;
  }
  // A command is one word ("open") or two ("project add").
  const pair = words.slice(0, 2).join(" ");
  const spec = byName.get(pair) ?? (words[0] ? byName.get(words[0]) : undefined);
  const command = spec?.name ?? words[0] ?? "";
  if (version && !command) return text(__VERSION__);
  const group = COMMANDS.filter((s) => s.name.startsWith(`${command} `));
  if (help && !spec) {
    // Help for a word that is no command is wrong usage, like the word on its own.
    if (command && !group.length) {
      const names = [...new Set(COMMANDS.map((s) => s.name.split(" ")[0]!))];
      throw new UsageError(`No help for "${words.join(" ")}": there is no such command.${didYouMean(command, names)} All commands: filemark help`);
    }
    if (words[1] !== undefined) {
      const subs = group.map((g) => g.name.split(" ")[1]!);
      throw new UsageError(`No help for "${words.join(" ")}": "${command}" has ${subs.join(", ")}.${didYouMean(words[1], subs)}`);
    }
    if (json) return { kind: "data", command: "help", data: (command && group.length ? group : COMMANDS).map(commandData) };
    return text(command && group.length ? group.map(commandHelp).join("\n\n") : overview(COMMANDS));
  }
  if (!command) return text(overview(COMMANDS));
  if (!spec) {
    if (group.length) {
      const next = words[1];
      const close = next ? didYouMean(next, group.map((g) => g.name.split(" ")[1]!)) : "";
      throw new UsageError(`"${command}" needs one of: ${group.map((g) => g.name.split(" ")[1]).join(", ")}.${close}`);
    }
    const names = [...new Set(COMMANDS.map((s) => s.name.split(" ")[0]!))];
    throw new UsageError(`Unknown command "${command}".${didYouMean(command, names)}`);
  }
  if (help) return json ? { kind: "data", command: "help", data: commandData(spec) } : text(commandHelp(spec));
  try {
    const typed: Typed = { args: words.slice(spec.name.split(" ").length), options: {} };
    for (const [name, value] of Object.entries({ ...options, ...(version && { version }) })) {
      const own = spec.options?.[name];
      // Every command takes it: one that has no option of its own never brings a window to the front anyway.
      if (!own && name === "background") continue;
      if (!own) throw new UsageError(`"${spec.name}" has no option --${name}.${didYouMean(`--${name}`, ["json", "help", ...Object.keys(spec.options ?? {})].map((o) => `--${o}`))}`);
      // Given twice, an option that takes one value keeps the last.
      typed.options[name] = Array.isArray(value) && !own.many ? value.at(-1) : (value as Typed["options"][string]);
    }
    placeProject(spec, typed);
    checkArgs(spec, typed.args);
    const data = spec.local?.(typed);
    if (data !== undefined) return { kind: "data", command: spec.name, data };
    if (!spec.request) throw new UsageError(`"${spec.name}" does nothing on its own.`);
    // An option such as --show or --clear makes a reading command show or change something.
    const given = (names?: string[]): boolean => !!names?.some((name) => typed.options[name] !== undefined && typed.options[name] !== false);
    const runs = given(spec.startsWith) ? "starts" : given(spec.readsWith) ? "reads" : spec.runs;
    return { kind: "request", command: spec.name, request: spec.request(typed), runs };
  } catch (err) {
    if (err instanceof UsageError) err.command = spec.name;
    throw err;
  }
}

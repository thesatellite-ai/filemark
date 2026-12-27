import type { CommandSpec, Runs } from "./spec";

/** The one rule for exit codes, in the general help and the skill. */
export const EXIT_CODES =
  "Exit codes: 0 done, 1 failed, 2 wrong usage (error code usage). Exit 1 with ok:true in --json means the command worked and the answer is no, or something was found: check and links check found problems, review wait ran out of time, changes accept or reject left a file alone. Each such command says so in its help.";

/** Options every command takes. */
export const COMMON_OPTIONS = {
  json: "Print {\"ok\":true,\"data\":…} or {\"ok\":false,\"error\":{\"code\",\"message\"}}.",
  help: "Help and examples for a command (also -h).",
} as const;

/** A command as plain data: what `help --json`, the app's Help page and the
 *  skill's reference read. */
export interface CommandData {
  name: string;
  /** "Project", "Group"… : what the Help page and the reference group it under. */
  area: string;
  usage: string;
  summary: string;
  args: { name: string; summary: string; optional: boolean; many: boolean }[];
  options: { name: string; value: string | null; summary: string; many: boolean }[];
  details: string[];
  output: string;
  errors: string[];
  examples: string[];
  /** What it needs from the app (reads, window or starts), and options that make it start Filemark. */
  runs: Runs;
  startsWith: string[];
  /** What it does while Filemark is closed, in a sentence. */
  whenClosed: string;
}

/** What a command does while Filemark is closed. Also in the skill's reference. */
export function whenClosed(spec: Pick<CommandSpec, "runs" | "startsWith" | "readsWith">): string {
  const showing = spec.startsWith?.length ? ` With ${spec.startsWith.map((o) => `--${o}`).join(" or ")} it starts Filemark.` : "";
  const reading = spec.readsWith?.length ? ` With ${spec.readsWith.map((o) => `--${o}`).join(" or ")} it reads the stored files instead.` : "";
  if (spec.runs === "reads") return `Reads the stored files; never starts Filemark.${showing}`;
  if (spec.runs === "window") return `Needs a live window: fails with not_running (exit 1); start Filemark with: filemark app start.${reading}`;
  return "Starts Filemark, in the background, when it is not running.";
}

/** Commands of one word come first under "Basics"; the rest by their first word. */
export function areaOf(name: string): string {
  const [first, second] = name.split(" ");
  return second ? first![0]!.toUpperCase() + first!.slice(1) : "Basics";
}

export function usageOf(spec: CommandSpec): string {
  const args = (spec.args ?? []).map((a) => {
    const word = a.many ? `${a.name}...` : a.name;
    return a.optional ? `[${word}]` : word;
  });
  const opts = Object.entries(spec.options ?? {}).map(([name, o]) => `[--${name}${o.value ? ` ${o.value}` : ""}${o.many ? " ..." : ""}]`);
  return ["filemark", spec.name, ...args, ...opts].join(" ");
}

export function commandData(spec: CommandSpec): CommandData {
  return {
    name: spec.name,
    area: areaOf(spec.name),
    usage: usageOf(spec),
    summary: spec.summary,
    args: (spec.args ?? []).map((a) => ({ name: a.name, summary: a.summary, optional: a.optional ?? false, many: a.many ?? false })),
    options: Object.entries(spec.options ?? {}).map(([name, o]) => ({ name, value: o.value ?? null, summary: o.summary, many: o.many ?? false })),
    details: spec.details ?? [],
    output: spec.output,
    errors: spec.errors ?? [],
    examples: spec.examples,
    runs: spec.runs,
    startsWith: spec.startsWith ?? [],
    whenClosed: whenClosed(spec),
  };
}

const table = (rows: [string, string][]): string[] => {
  const width = Math.max(...rows.map(([left]) => left.length)) + 2;
  return rows.map(([left, right]) => `  ${left.padEnd(width)}${right}`);
};

export function overview(specs: readonly CommandSpec[]): string {
  const areas = new Map<string, CommandSpec[]>();
  for (const spec of specs) areas.set(areaOf(spec.name), [...(areas.get(areaOf(spec.name)) ?? []), spec]);
  const width = Math.max(...specs.map((s) => s.name.length)) + 2;
  return [
    "Filemark: read and edit your projects' documents.",
    "",
    "Usage: filemark COMMAND [options]",
    "",
    ...[...areas].flatMap(([area, list]) => [`${area}:`, ...list.map((s) => `  ${s.name.padEnd(width)}${s.summary}`), ""]),
    "Options for every command:",
    "  --json        Print {\"ok\":true,\"data\":…} or {\"ok\":false,\"error\":…}",
    "  -h, --help    Help and examples for a command",
    "  --background  Leave the window you are in at the front (most commands never bring one forward)",
    "",
    "Examples:",
    "  filemark project add .",
    "  filemark open docs/PLAN.md:120",
    "  filemark search \"build order\" --json",
    "  filemark help --json",
    "",
    EXIT_CODES,
  ].join("\n");
}

export function commandHelp(spec: CommandSpec): string {
  const d = commandData(spec);
  const args = d.args.map((a): [string, string] => [a.name, a.summary]);
  const opts = d.options.map((o): [string, string] => [`--${o.name}${o.value ? ` ${o.value}` : ""}`, o.summary]);
  opts.push(["--json", "Print the result as JSON."]);
  if (!spec.options?.background && spec.runs !== "reads") opts.push(["--background", "Taken, and changes nothing: this command never brings a window to the front."]);
  return [
    `Usage: ${d.usage}`,
    "",
    `${d.summary}.`,
    ...(args.length ? ["", "Arguments:", ...table(args)] : []),
    "",
    "Options:",
    ...table(opts),
    ...(d.details.length ? ["", ...d.details.map((line) => `  ${line}`)] : []),
    "",
    "With Filemark closed:",
    `  ${d.whenClosed}`,
    "",
    "Prints:",
    `  ${d.output}`,
    ...(d.errors.length ? ["", "Can go wrong:", ...d.errors.map((e) => `  ${e}`)] : []),
    "",
    "Examples:",
    ...d.examples.map((e) => `  ${e}`),
  ].join("\n");
}

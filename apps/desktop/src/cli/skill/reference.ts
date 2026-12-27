import { areaOf, usageOf, whenClosed } from "../help";
import type { CommandSpec } from "../spec";

/** Markdown table cells can't hold a bare "|". */
const cell = (text: string): string => text.replaceAll("|", "\\|");

/** A link target GitHub-style renderers make from a heading. */
const anchor = (name: string): string => name.toLowerCase().replaceAll(" ", "-");

function section(spec: CommandSpec): string[] {
  const args = spec.args ?? [];
  const options = Object.entries(spec.options ?? {});
  return [
    `### ${spec.name}`,
    "",
    `${spec.summary}.`,
    "",
    "```",
    usageOf(spec),
    "```",
    ...(args.length
      ? ["", "| Argument | |", "|---|---|", ...args.map((a) => `| \`${a.name}\`${a.optional ? " (optional)" : ""} | ${cell(a.summary)} |`)]
      : []),
    ...(options.length
      ? ["", "| Option | |", "|---|---|", ...options.map(([name, o]) => `| \`--${name}${o.value ? ` ${o.value}` : ""}\`${o.many ? " (more than once)" : ""} | ${cell(o.summary)} |`)]
      : []),
    ...(spec.details?.length ? ["", ...spec.details.map((d) => `- ${d}`)] : []),
    "",
    `**With Filemark closed:** ${whenClosed(spec)}`,
    "",
    `**Prints:** ${spec.output}`,
    ...(spec.errors?.length ? ["", "**Can go wrong:**", "", ...spec.errors.map((e) => `- ${e}`)] : []),
    "",
    "```bash",
    ...spec.examples,
    "```",
  ];
}

function byArea(commands: readonly CommandSpec[]): Map<string, CommandSpec[]> {
  const areas = new Map<string, CommandSpec[]>();
  for (const spec of commands) areas.set(areaOf(spec.name), [...(areas.get(areaOf(spec.name)) ?? []), spec]);
  return areas;
}

/** The `cli` guide: every command, written from the same descriptions as `--help`. */
export function cliReference(commands: readonly CommandSpec[]): string {
  return [
    "# filemark: every command",
    "",
    "Made from the same descriptions as `filemark help`, so it matches this version of the app.",
    "",
    "Every command also takes `--json` (print `{\"ok\":true,\"data\":…}` or `{\"ok\":false,\"error\":{\"code\",\"message\"}}`) and `-h` / `--help`. Exit codes: 0 done, 1 failed, 2 wrong usage.",
    "",
    ...[...byArea(commands)].flatMap(([area, list]) => [`- **${area}:** ${list.map((c) => `[${c.name}](#${anchor(c.name)})`).join(" · ")}`]),
    "",
    [...byArea(commands)].flatMap(([area, list]) => [`## ${area}`, "", ...list.flatMap((c) => [...section(c), ""])]).join("\n").trimEnd(),
    "",
  ].join("\n");
}

import { didYouMean } from "../../shared/nearest";
import { CommandFailed } from "../args";
import { guides, type Guide, type GuideKind, SKILL_NAME } from "../skill";
import type { CommandSpec } from "../spec";
import { allCommands } from "./index";

/** Read only when a guide is asked for, so the command list can include this file. */
const allGuides = (): Guide[] => guides(allCommands);

const HEADINGS: Record<GuideKind, string> = { guide: "Guide", reference: "Reference", playbook: "Playbooks" };

/** Keeps each guide on one line of a terminal; --json has the whole text. */
const LINE_WIDTH = 120;
const oneLine = (text: string, room: number): string => (text.length <= room ? text : `${text.slice(0, room - 1).trimEnd()}…`);

export const skillsCommands: CommandSpec[] = [
  {
    name: "skills list",
    runs: "reads",
    summary: "List the guides that teach an agent to use Filemark",
    details: [
      "The guides are part of this command, so they always match the installed app. The app does not need to run.",
      `They are also shipped as a skill folder: Filemark.app/Contents/Resources/skills/${SKILL_NAME}.`,
    ],
    output: "Each guide with one line on when to use it. --json: a list of {name, kind, path, description}; kind is guide, reference or playbook, path is the file in the skill folder.",
    examples: ["filemark skills list", "filemark skills list --json"],
    local: () => allGuides().map(({ body: _, ...rest }) => rest),
    render: (list: Omit<Guide, "body">[]) => {
      const width = Math.max(...list.map((g) => g.name.length)) + 2;
      const kinds = [...new Set(list.map((g) => g.kind))];
      return [
        "Guides for agents. Read one with: filemark skills get NAME",
        ...kinds.flatMap((kind) => ["", HEADINGS[kind], ...list.filter((g) => g.kind === kind).map((g) => `  ${g.name.padEnd(width)}${oneLine(g.description, LINE_WIDTH - width - 2)}`)]),
      ].join("\n");
    },
  },
  {
    name: "skills get",
    runs: "reads",
    summary: "Print one guide",
    args: [{ name: "NAME", summary: "core (start here), cli (every command), or a playbook name from filemark skills list" }],
    output: "The guide as markdown. --json: {name, kind, path, description, body}; body is the markdown.",
    errors: ["No guide by that name: the message lists the names there are."],
    examples: ["filemark skills get core", "filemark skills get show-a-document", "filemark skills get cli --json"],
    local: ({ args }) => {
      const list = allGuides();
      const guide = list.find((g) => g.name === args[0]);
      if (!guide) {
        const names = list.map((g) => g.name);
        throw new CommandFailed("not_found", `No guide "${args[0]}".${didYouMean(args[0]!, names)} There are: ${names.join(", ")}.`);
      }
      return guide;
    },
    render: (guide: Guide) => guide.body.trimEnd(),
  },
];

import type { CommandSpec } from "../spec";
import askForReview from "./playbooks/ask-for-review.md?raw";
import changeSettings from "./playbooks/change-settings.md?raw";
import driveTheWindow from "./playbooks/drive-the-window.md?raw";
import findAndRead from "./playbooks/find-and-read.md?raw";
import reviewWithNotes from "./playbooks/review-with-notes.md?raw";
import setUpAProject from "./playbooks/set-up-a-project.md?raw";
import showADocument from "./playbooks/show-a-document.md?raw";
import { cliReference } from "./reference";
import skill from "./SKILL.md?raw";

/** The skill's folder name, and the `name` in its SKILL.md. */
export const SKILL_NAME = "filemark-desktop";

export type GuideKind = "guide" | "reference" | "playbook";

export interface Guide {
  name: string;
  kind: GuideKind;
  /** Where it sits in the shipped skill folder. */
  path: string;
  /** When to use it, one line. */
  description: string;
  /** The markdown, without its frontmatter. */
  body: string;
}

const PLAYBOOKS: Record<string, string> = {
  "show-a-document": showADocument,
  "set-up-a-project": setUpAProject,
  "review-with-notes": reviewWithNotes,
  "ask-for-review": askForReview,
  "find-and-read": findAndRead,
  "change-settings": changeSettings,
  "drive-the-window": driveTheWindow,
};

/** Splits "---\nkey: value\n---\nbody". Values are single lines. */
export function splitFrontmatter(text: string): { fields: Record<string, string>; body: string } {
  const match = /^---\n([^]*?)\n---\n+/.exec(text);
  if (!match) return { fields: {}, body: text };
  const fields: Record<string, string> = {};
  for (const line of match[1]!.split("\n")) {
    const colon = line.indexOf(":");
    if (colon > 0) fields[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return { fields, body: text.slice(match[0].length) };
}

/** A playbook says when to use it on its "**Intent:**" line. */
const intentOf = (body: string): string => /^\*\*Intent:\*\* (.+)$/m.exec(body)?.[1] ?? "";

/** Every guide, in the order `skills list` shows them. The command reference is
 *  written from the command descriptions, so it always matches this version. */
export function guides(commands: readonly CommandSpec[]): Guide[] {
  const core = splitFrontmatter(skill);
  return [
    { name: "core", kind: "guide", path: "SKILL.md", description: core.fields.description ?? "", body: core.body },
    {
      name: "cli",
      kind: "reference",
      path: "references/cli.md",
      description: "Every command: usage, arguments, options, what it prints, what can go wrong, examples.",
      body: cliReference(commands),
    },
    ...Object.entries(PLAYBOOKS).map(([name, body]): Guide => ({ name, kind: "playbook", path: `playbooks/${name}.md`, description: intentOf(body), body })),
  ];
}


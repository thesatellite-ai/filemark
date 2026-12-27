import checkDocuments from "../../../../docs/guides/check-documents.md?raw";
import commandLine from "../../../../docs/guides/command-line.md?raw";
import driveTheWindow from "../../../../docs/guides/drive-the-window.md?raw";
import editFiles from "../../../../docs/guides/edit-files.md?raw";
import exportImages from "../../../../docs/guides/export-images.md?raw";
import findAndSearch from "../../../../docs/guides/find-and-search.md?raw";
import gettingStarted from "../../../../docs/guides/getting-started.md?raw";
import github from "../../../../docs/guides/github.md?raw";
import links from "../../../../docs/guides/links.md?raw";
import readDocuments from "../../../../docs/guides/read-documents.md?raw";
import settings from "../../../../docs/guides/settings.md?raw";
import tabsGroupsAndSides from "../../../../docs/guides/tabs-groups-and-sides.md?raw";
import tasksNotesAndRevisions from "../../../../docs/guides/tasks-notes-and-revisions.md?raw";
import workWithAgents from "../../../../docs/guides/work-with-agents.md?raw";
import type { GuideId } from "./guideNames";

/**
 * The how-to guides, from docs/guides of the repository: the same files are
 * read on GitHub, under Help in the app and with `filemark guide show`. The app
 * carries their text, so they work offline.
 *
 * A new guide: its file, its name in guideNames.ts, a line here and a row in
 * docs/guides/README.md. test/user-guides.test.ts checks every command, key
 * and link in them, and that every feature has its place in one.
 */
const TEXTS: Record<GuideId, string> = {
  "getting-started": gettingStarted,
  "find-and-search": findAndSearch,
  "tabs-groups-and-sides": tabsGroupsAndSides,
  "read-documents": readDocuments,
  "export-images": exportImages,
  "edit-files": editFiles,
  links,
  "tasks-notes-and-revisions": tasksNotesAndRevisions,
  github,
  "work-with-agents": workWithAgents,
  "check-documents": checkDocuments,
  settings,
  "command-line": commandLine,
  "drive-the-window": driveTheWindow,
};

export interface GuideSection {
  title: string;
  /** Its heading's id in the page, as GitHub makes it. */
  slug: string;
  /** The text under the heading, with its markdown. */
  text: string;
}

export interface AppGuide {
  name: GuideId;
  title: string;
  /** What it is for: the text under the title. */
  summary: string;
  sections: GuideSection[];
  /** All of it, as markdown. */
  body: string;
}

/** As GitHub and the viewer make a heading's id (headingSlug in @filemark/mdx, which needs a page). */
const slugOf = (title: string): string => title.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");

/** Lines that start with "## " are headings; the guides have none in a code block, which a test checks. */
function read(name: GuideId, body: string): AppGuide {
  const [head = "", ...parts] = body.split(/^## /m);
  const [title = "", ...summary] = head.trim().split("\n");
  return {
    name,
    title: title.replace(/^# /, ""),
    summary: summary.join("\n").trim(),
    sections: parts.map((part) => {
      const [heading = "", ...text] = part.split("\n");
      return { title: heading.trim(), slug: slugOf(heading.trim()), text: text.join("\n").trim() };
    }),
    body: body.trimEnd(),
  };
}

export const GUIDES: readonly AppGuide[] = (Object.keys(TEXTS) as GuideId[]).map((name) => read(name, TEXTS[name]));

export const guideOf = (name: GuideId): AppGuide => GUIDES.find((g) => g.name === name)!;

/** How well a guide fits what was typed: 3 by its title, 2 by a heading, 1 by its text, 0 not at all. */
function scoreOf(guide: AppGuide, matches: (texts: string[]) => boolean): number {
  if (!matches([guide.title, guide.name, guide.body])) return 0;
  if (matches([guide.title, guide.name])) return 3;
  return guide.sections.some((s) => matches([s.title])) ? 2 : 1;
}

export interface FoundGuide {
  guide: AppGuide;
  /** The sections that have all the words, those with them in the heading first. */
  sections: GuideSection[];
}

/** The guides that fit, best first; equal ones keep their order. */
export function findGuides(matches: (texts: string[]) => boolean): FoundGuide[] {
  return GUIDES.map((guide) => ({ guide, score: scoreOf(guide, matches) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ guide }) => {
      const byTitle = guide.sections.filter((s) => matches([s.title]));
      return { guide, sections: [...byTitle, ...guide.sections.filter((s) => !byTitle.includes(s) && matches([s.title, s.text]))] };
    });
}

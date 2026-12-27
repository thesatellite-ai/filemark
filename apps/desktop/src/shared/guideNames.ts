/** The guides of docs/guides, in the order the lists show them. Apart from their texts (guides.ts), so the feature list and the tabs need no texts. */
export const GUIDE_TITLES = {
  "getting-started": "Get started",
  "find-and-search": "Find and search",
  "tabs-groups-and-sides": "Tabs, groups and two sides",
  "read-documents": "Read documents",
  "export-images": "Export images",
  "edit-files": "Edit and organise files",
  links: "Links",
  "tasks-notes-and-revisions": "Tasks, notes and revisions",
  github: "Folders from GitHub",
  "work-with-agents": "Work with agents",
  "check-documents": "Check documents",
  settings: "Settings and shortcuts",
  "command-line": "The filemark command",
  "drive-the-window": "Use the window from the terminal",
} as const;

export type GuideId = keyof typeof GUIDE_TITLES;

/** A guide, or a heading in it: "github#keep-it-up-to-date". */
export type GuidePlace = GuideId | `${GuideId}#${string}`;

export const GUIDE_NAMES = Object.keys(GUIDE_TITLES) as GuideId[];

export const isGuide = (name: string): name is GuideId => Object.hasOwn(GUIDE_TITLES, name);

export function guidePlace(place: string): { name: GuideId; heading?: string } | null {
  const [name = "", heading] = place.split("#");
  return isGuide(name) ? { name, ...(heading && { heading }) } : null;
}

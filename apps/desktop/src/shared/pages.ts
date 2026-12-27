import { fileId, type FileAddress } from "./contract";
import { GUIDE_TITLES, isGuide, type GuideId } from "./guideNames";

/**
 * Tabs that are not files of the project: the pages Settings, Help and its
 * Shortcuts, and settings.jsonc (shared/settingsAddress.ts). Each is kept as
 * an address in this one folder, which no project has: real folder ids are
 * random UUIDs. So such a tab is pinned, moved to a group or to the other side
 * and saved with the session the way a file is, and 0.1.1, which does not know
 * them, drops it like a file of a removed folder and keeps the other tabs.
 * Compare tabs, changes tabs and the how-to guides are such tabs too (compareAddress, changesAddress and guideTabId below).
 */
export const APP_FOLDER = "filemark";

/** A tab that is not a file of the project (a page, or settings.jsonc). */
export const isAppTab = (address: FileAddress | null | undefined): boolean => address?.folderId === APP_FOLDER;
export const isAppTabId = (id: string | null | undefined): boolean => id?.startsWith(`${APP_FOLDER}:`) ?? false;

/** Each page and the name on its tab. */
export const PAGES = {
  settings: "Settings",
  help: "Help",
  shortcuts: "Keyboard shortcuts",
  needs: "Needs you",
  check: "Document check",
} as const;

export type PageId = keyof typeof PAGES;

const isPage = (name: string): name is PageId => Object.keys(PAGES).includes(name);

export const pageAddress = (page: PageId): FileAddress => ({ folderId: APP_FOLDER, relPath: page });

/** The tab id of a page: "filemark:settings". */
export const pageTabId = (page: PageId): string => fileId(pageAddress(page));

/** The page of an address, or null for a file. */
export const pageOf = (address: FileAddress | null | undefined): PageId | null =>
  address?.folderId === APP_FOLDER && isPage(address.relPath) ? address.relPath : null;

/** The page of a tab id, or null for a file. */
export function pageOfId(id: string | null | undefined): PageId | null {
  const prefix = `${APP_FOLDER}:`;
  if (!id?.startsWith(prefix)) return null;
  const name = id.slice(prefix.length);
  return isPage(name) ? name : null;
}

/**
 * A compare tab: two files side by side, or one file's text here against the
 * disk's (`left` null). Its address holds both file ids, one per line, so a
 * rename or move of either one moves the tab too (shared/rekey.ts), and the
 * same pair always has the same tab.
 */
export interface ComparePair {
  /** The file on the left; null: the disk's text of `right`. */
  left: string | null;
  right: string;
}

const COMPARE = "compare";

export const compareAddress = (pair: ComparePair): FileAddress => ({ folderId: APP_FOLDER, relPath: [COMPARE, pair.left ?? "", pair.right].join("\n") });

export const compareTabId = (pair: ComparePair): string => fileId(compareAddress(pair));

/** The pair of a compare tab id, or null for any other tab. */
export function compareOfId(id: string | null | undefined): ComparePair | null {
  if (!id?.startsWith(`${APP_FOLDER}:${COMPARE}\n`)) return null;
  const [, left, right, ...rest] = id.split("\n");
  if (left === undefined || !right || rest.length) return null;
  return { left: left || null, right };
}

/** The files a compare tab shows. */
export const comparedFiles = (pair: ComparePair): string[] => (pair.left ? [pair.left, pair.right] : [pair.right]);

/** The path of a file id inside its folder (folder ids have no ":"). */
export const pathOfId = (id: string): string => id.slice(id.indexOf(":") + 1);
const baseOf = (id: string): string => pathOfId(id).slice(pathOfId(id).lastIndexOf("/") + 1);

/** "a.md ↔ b.md", the paths when both have one name, or "a.md (on disk ↔ yours)". */
export function compareName(pair: ComparePair): string {
  if (!pair.left) return `${baseOf(pair.right)} (on disk ↔ yours)`;
  const [a, b] = [baseOf(pair.left), baseOf(pair.right)];
  return a === b ? `${pathOfId(pair.left)} ↔ ${pathOfId(pair.right)}` : `${a} ↔ ${b}`;
}

/** A changes tab: what was changed in a file outside Filemark. Its address holds the file's id, as a compare tab's does. */
const CHANGES = "changes";

export const changesAddress = (file: string): FileAddress => ({ folderId: APP_FOLDER, relPath: `${CHANGES}\n${file}` });
export const changesTabId = (file: string): string => fileId(changesAddress(file));

/** The file of a changes tab id, or null for any other tab. */
export function changesOfId(id: string | null | undefined): string | null {
  const prefix = `${APP_FOLDER}:${CHANGES}\n`;
  const file = id?.startsWith(prefix) ? id.slice(prefix.length) : "";
  return file && !file.includes("\n") ? file : null;
}

export const changesName = (file: string): string => `${baseOf(file)} (changes)`;

/** A how-to guide (guides.ts). */
const GUIDE = "guide";

export const guideTabId = (name: GuideId): string => fileId({ folderId: APP_FOLDER, relPath: `${GUIDE}\n${name}` });

/** The guide of a tab id, or null for any other tab. */
export function guideOfId(id: string | null | undefined): GuideId | null {
  const prefix = `${APP_FOLDER}:${GUIDE}\n`;
  const name = id?.startsWith(prefix) ? id.slice(prefix.length) : "";
  return isGuide(name) ? name : null;
}

/** What an app tab that is no file shows. Null for a file, settings.jsonc too. */
export type AppView = { kind: "page"; page: PageId } | { kind: "guide"; guide: GuideId } | { kind: "compare"; pair: ComparePair } | { kind: "changes"; file: string };

export function appViewOfId(id: string | null | undefined): AppView | null {
  const page = pageOfId(id);
  if (page) return { kind: "page", page };
  const guide = guideOfId(id);
  if (guide) return { kind: "guide", guide };
  const file = changesOfId(id);
  if (file) return { kind: "changes", file };
  const pair = compareOfId(id);
  return pair && { kind: "compare", pair };
}

export const appViewOf = (address: FileAddress | null | undefined): AppView | null => (address?.folderId === APP_FOLDER ? appViewOfId(fileId(address)) : null);

/** The name on the tab of an app view; null for a file. */
export function appViewName(id: string | null | undefined): string | null {
  const view = appViewOfId(id);
  if (!view) return null;
  if (view.kind === "changes") return changesName(view.file);
  if (view.kind === "guide") return GUIDE_TITLES[view.guide];
  return view.kind === "page" ? PAGES[view.page] : compareName(view.pair);
}

/** The address of any app tab id ("filemark:…"), or null for a file's id. */
export const appTabAddress = (id: string): FileAddress | null => (isAppTabId(id) ? { folderId: APP_FOLDER, relPath: id.slice(APP_FOLDER.length + 1) } : null);

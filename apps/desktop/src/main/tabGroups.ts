import { randomBytes } from "node:crypto";
import { fileId, MIN_PANE_SHARE, type FileAddress, type PaneTabs, type ProjectSession, type Split, type TabGroup, type ViewMode } from "../shared/contract";
import { applyTabOp, sameAddress, TabOpError, tidyTabs, type TabOp, type Tabs } from "../shared/tabOps";
import { didYouMean } from "../shared/nearest";
import { comparedFiles, compareOfId } from "../shared/pages";
import { UserError } from "./errors";

/**
 * Tab groups of one project, kept in its session file.
 *
 * The top-level `tabs`, `active` and `scroll` are what the window shows now,
 * so an older version of the app still opens the file. A group that is not
 * locked keeps the same tabs as what is shown; a locked one keeps its saved
 * tabs and gets them back each time it is opened.
 */

export const DEFAULT_GROUP = "default";
const DEFAULT_NAME = "Default";
export const MAX_NAME = 60;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isAddress = (v: unknown): v is FileAddress => isObject(v) && typeof v.folderId === "string" && typeof v.relPath === "string";
const isScroll = (v: unknown): v is Record<string, number> => isObject(v) && Object.values(v).every((n) => typeof n === "number");

/**
 * Tabs this version can't read, which a later version wrote. They are kept
 * next to the tab they followed and written back, so going back and forth
 * between versions never loses them. Keyed by the session or the group.
 */
interface UnknownTab {
  after: FileAddress | null;
  tab: unknown;
}
const unknownTabs = new WeakMap<object, UnknownTab[]>();

function readTabs(owner: object, raw: unknown): FileAddress[] {
  const tabs: FileAddress[] = [];
  const unknown: UnknownTab[] = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    if (isAddress(t)) tabs.push(t);
    else unknown.push({ after: tabs.at(-1) ?? null, tab: t });
  }
  if (unknown.length) unknownTabs.set(owner, unknown);
  return tabs;
}

/** The tabs as written: unknown ones go back after the tab they followed, or
 *  at the end when that tab was closed. */
function writeTabs(owner: object, tabs: FileAddress[]): unknown[] {
  const unknown = unknownTabs.get(owner);
  if (!unknown) return tabs;
  const after = (t: FileAddress | null): unknown[] => unknown.filter((u) => (u.after && t ? sameAddress(u.after, t) : u.after === t)).map((u) => u.tab);
  const lost = unknown.filter((u) => u.after && !tabs.some((t) => sameAddress(t, u.after!))).map((u) => u.tab);
  return [...after(null), ...tabs.flatMap((t) => [t, ...after(t)]), ...lost];
}

/** What goes in the session file. */
export const writeSession = (s: ProjectSession): unknown => ({
  ...s,
  tabs: writeTabs(s, s.tabs),
  ...writeSplit(s.split),
  groups: s.groups.map((g) => ({ ...g, tabs: writeTabs(g, g.tabs), ...writeSplit(g.split) })),
});

/** A second pane writes its tabs the same way, unknown ones included. */
const writeSplit = (split: Split | undefined): { split?: unknown } =>
  split ? { split: { ...split, other: { ...split.other, tabs: writeTabs(split.other, split.other.tabs) } } } : {};

const NO_TABS: Tabs = { tabs: [], active: null, pinned: [], preview: null };

export const emptySession = (): ProjectSession => ({
  groups: [newGroup(DEFAULT_GROUP, DEFAULT_NAME, NO_TABS, {})],
  group: DEFAULT_GROUP,
  ...NO_TABS,
  scroll: {},
  bounds: null,
});

function newGroup(id: string, name: string, tabs: Tabs, scroll: Record<string, number>): TabGroup {
  return { id, name, locked: false, ...copyTabs(tidyTabs(tabs)), scroll: { ...scroll } };
}

const copyTabs = ({ tabs, active, pinned, preview }: Tabs): Tabs => ({ tabs: [...tabs], active, pinned: [...pinned], preview });

/** Pinned and preview tabs of a stored group or session. Files from before
 *  version 0.1.2 have neither. */
function readMarks(raw: Record<string, unknown>, tabs: FileAddress[], active: FileAddress | null): Tabs {
  const pinned = Array.isArray(raw.pinned) ? raw.pinned.filter(isAddress) : [];
  return tidyTabs({ tabs, active, pinned, preview: isAddress(raw.preview) ? raw.preview : null });
}

/**
 * The second pane as stored, or nothing when it is broken or has no tabs: the
 * window then shows one pane, as before side by side existed.
 */
function readSplit(raw: unknown): Split | undefined {
  if (!isObject(raw) || !isObject(raw.other) || (raw.side !== "left" && raw.side !== "right")) return undefined;
  const o = raw.other;
  const other = { scroll: isScroll(o.scroll) ? { ...o.scroll } : {} } as PaneTabs;
  Object.assign(other, readMarks(o, readTabs(other, o.tabs), isAddress(o.active) ? o.active : null));
  if (!other.tabs.length) return undefined;
  const views = readViews(o.views);
  if (views) other.views = views;
  if (!other.active) other.active = other.tabs[0]!;
  const ratio = typeof raw.ratio === "number" && Number.isFinite(raw.ratio) ? raw.ratio : 0.5;
  const split: Split = { other, side: raw.side, ratio: Math.min(1 - MIN_PANE_SHARE, Math.max(MIN_PANE_SHARE, ratio)) };
  if (raw.together === true) split.together = true;
  return split;
}

const VIEWS: readonly ViewMode[] = ["rendered", "raw", "github"];
const isView = (v: unknown): v is ViewMode => VIEWS.includes(v as ViewMode);

/** Files' views as stored, without the ones this version does not know. */
export const readViews = (raw: unknown): Record<string, ViewMode> | undefined =>
  isObject(raw) ? Object.fromEntries(Object.entries(raw).filter((e): e is [string, ViewMode] => isView(e[1]))) : undefined;

/** The second pane a window sent, checked like a stored one, with only the
 *  files of folders still in the project. */
export function knownSplit(raw: unknown, known: (a: FileAddress) => boolean): Split | undefined {
  const split = readSplit(raw);
  if (!split) return undefined;
  const o = split.other;
  const tabs = o.tabs.filter(known);
  if (!tabs.length) return undefined;
  const active = o.active && known(o.active) ? o.active : tabs[0]!;
  split.other = { ...tidyTabs({ tabs, active, pinned: o.pinned.filter(known), preview: o.preview && known(o.preview) ? o.preview : null }), scroll: o.scroll, ...(o.views && { views: o.views }) };
  return split;
}

/** A copy that keeps the unknown tabs of the second pane. */
function copySplit(split: Split | undefined): Split | undefined {
  if (!split) return undefined;
  const other: PaneTabs = { ...copyTabs(tidyTabs(split.other)), scroll: { ...split.other.scroll }, ...(split.other.views && { views: { ...split.other.views } }) };
  moveUnknown(split.other, other);
  return {
    other,
    side: split.side,
    ratio: split.ratio,
    ...(split.together && { together: true }),
  };
}

/** Sets or removes the second pane, so a session without one is written as before. */
function setSplit(o: { split?: Split }, split: Split | undefined): void {
  if (split) o.split = split;
  else delete o.split;
}

/**
 * A session file as stored, or null when it can't be one. A file without
 * groups (version 0.1.0) becomes one group, Default, with its tabs. Fields this
 * version does not know are kept as they are; broken groups are dropped.
 */
export function readSession(raw: unknown): ProjectSession | null {
  if (!isObject(raw) || !Array.isArray(raw.tabs) || !isObject(raw.scroll)) return null;
  const session = {} as ProjectSession;
  const shown = readMarks(raw, readTabs(session, raw.tabs), isAddress(raw.active) ? raw.active : null);
  const scroll = isScroll(raw.scroll) ? raw.scroll : {};
  const groups: TabGroup[] = [];
  for (const g of Array.isArray(raw.groups) ? raw.groups : []) {
    if (!isObject(g) || typeof g.id !== "string" || typeof g.name !== "string" || groups.some((o) => o.id === g.id)) continue;
    const group = Object.assign({} as TabGroup, g, { id: g.id, name: g.name, locked: g.locked === true, scroll: isScroll(g.scroll) ? g.scroll : {} });
    Object.assign(group, readMarks(g, readTabs(group, g.tabs), isAddress(g.active) ? g.active : null));
    setSplit(group, readSplit(g.split));
    groups.push(group);
  }
  // Default is always there, first, and never locked.
  const found = groups.find((g) => g.id === DEFAULT_GROUP);
  const fallback = found ?? newGroup(DEFAULT_GROUP, DEFAULT_NAME, shown, scroll);
  if (!found) moveUnknown(session, fallback);
  // Changed in place, so its unknown tabs stay with it.
  Object.assign(fallback, { name: DEFAULT_NAME, locked: false });
  const ordered = [fallback, ...groups.filter((g) => g !== found)];
  const group = typeof raw.group === "string" && ordered.some((g) => g.id === raw.group) ? raw.group : DEFAULT_GROUP;
  Object.assign(session, raw, { groups: ordered, group, ...shown, scroll, bounds: (raw.bounds as ProjectSession["bounds"]) ?? null });
  setSplit(session, readSplit(raw.split));
  return session;
}

export const shownGroup = (s: ProjectSession): TabGroup => s.groups.find((g) => g.id === s.group) ?? s.groups[0]!;

/** By number (1 is Default), id or name without regard to capitals. */
export function findGroup(s: ProjectSession, key: string): TabGroup {
  const clean = key.trim();
  const byNumber = /^\d+$/.test(clean) ? s.groups[Number(clean) - 1] : undefined;
  const found = byNumber ?? s.groups.find((g) => g.id === clean) ?? s.groups.find((g) => sameName(g.name, clean));
  if (found) return found;
  const list = s.groups.map((g, i) => `  ${i + 1}  ${g.name}`).join("\n");
  const close = didYouMean(clean, s.groups.map((g) => g.name));
  throw new UserError("not_found", `No group "${key}" in this project.${close} Groups:\n${list}`);
}

const sameName = (a: string, b: string): boolean => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

function checkName(s: ProjectSession, name: string, except?: TabGroup): string {
  const clean = name.trim();
  if (!clean) throw new UserError("invalid", "The group name is empty.");
  if (clean.length > MAX_NAME) throw new UserError("invalid", `A group name can have at most ${MAX_NAME} characters.`);
  if (/^\d+$/.test(clean)) throw new UserError("invalid", "A group name can't be only a number, since numbers pick groups by position.");
  const taken = s.groups.find((g) => g !== except && sameName(g.name, clean));
  if (taken) throw new UserError("invalid", `There is already a group called "${taken.name}".`);
  return clean;
}

function notDefault(g: TabGroup, what: string): void {
  if (g.id === DEFAULT_GROUP) throw new UserError("invalid", `The Default group can't be ${what}.`);
}

const tabsIn = ({ tabs, active, pinned, preview }: Tabs): Tabs => ({ tabs, active, pinned, preview });

/** The tabs of a group: what is shown for the shown one, else what it keeps. */
export const tabsOf = (s: ProjectSession, g: TabGroup): Tabs => tabsIn(g.id === s.group ? s : g);

/** Locked groups that were left showing other tabs than the ones they keep. */
const leftChanged = new WeakSet<TabGroup>();

const sameTabs = (a: Tabs, b: Tabs): boolean =>
  JSON.stringify([a.tabs.map(key), a.pinned.map(key)]) === JSON.stringify([b.tabs.map(key), b.pinned.map(key)]);

/** A locked group shown with other tabs than it keeps: opening it again brings
 *  its saved tabs back, unless "group save" keeps these. */
export const hasUnsavedTabs = (s: ProjectSession, g: TabGroup): boolean => g.locked && g.id === s.group && !sameTabs(s, g);

/** Shows another group. False when it is already shown; else whether a locked
 *  group's saved tabs came back in place of the changed ones it was left with. */
export function switchGroup(s: ProjectSession, id: string): false | { savedTabsBack: boolean } {
  if (id === s.group) return false;
  const g = s.groups.find((o) => o.id === id);
  if (!g) return false;
  const left = shownGroup(s);
  if (left.locked && !sameTabs(s, left)) leftChanged.add(left);
  const savedTabsBack = leftChanged.delete(g);
  s.group = id;
  Object.assign(s, copyTabs(g), { scroll: { ...g.scroll } });
  moveUnknown(g, s);
  setSplit(s, copySplit(g.split));
  return { savedTabsBack };
}

/** The window was opened (not reloaded): a locked group gets its saved tabs back. */
export function reopenShown(s: ProjectSession): void {
  const g = shownGroup(s);
  if (!g.locked) return;
  leftChanged.delete(g);
  Object.assign(s, copyTabs(g), { scroll: { ...g.scroll } });
  moveUnknown(g, s);
  setSplit(s, copySplit(g.split));
}

/** What is shown now has the unknown tabs of `from` too. */
function moveUnknown(from: object, to: object): void {
  const unknown = unknownTabs.get(from);
  if (unknown) unknownTabs.set(to, unknown);
  else unknownTabs.delete(to);
}

/**
 * What the window shows, sent with the group it belongs to. A save for a group
 * that is no longer shown is late and is dropped, so it can't write one
 * group's tabs into another. Returns false then.
 */
export function recordShown(s: ProjectSession, groupId: string, shown: Tabs & { scroll: Record<string, number>; split?: Split }): boolean {
  if (groupId !== s.group) return false;
  Object.assign(s, tidyTabs(shown), { scroll: shown.scroll });
  // The window sends a new second pane each time; its unknown tabs stay.
  const views = shown.split?.other.views;
  const split = shown.split ? { ...shown.split, other: { ...tidyTabs(shown.split.other), scroll: shown.split.other.scroll, ...(views && { views }) } } : undefined;
  if (split && s.split) moveUnknown(s.split.other, split.other);
  setSplit(s, split);
  const g = shownGroup(s);
  if (!g.locked) {
    Object.assign(g, copyTabs(s), { scroll: { ...shown.scroll } });
    setSplit(g, copySplit(s.split));
  }
  // A locked group keeps its tabs, but where the reader is in them still counts.
  else for (const t of g.tabs) if (shown.scroll[key(t)] !== undefined) g.scroll[key(t)] = shown.scroll[key(t)]!;
  return true;
}

const key = (t: FileAddress): string => `${t.folderId}:${t.relPath}`;

/** Sets the tabs of a group. The shown one changes what is shown. */
export function setTabs(s: ProjectSession, g: TabGroup, tabs: Tabs): void {
  if (g.id === s.group) {
    const scroll = Object.fromEntries(tabs.tabs.flatMap((t) => (s.scroll[key(t)] !== undefined ? [[key(t), s.scroll[key(t)]!]] : [])));
    recordShown(s, g.id, { ...tabs, scroll });
  } else {
    Object.assign(g, copyTabs(tidyTabs(tabs)));
  }
}

/** Applies a tab change to a group, with a message the user can act on. */
export function changeTabs(s: ProjectSession, g: TabGroup, op: TabOp): Tabs {
  try {
    return applyTabOp(tabsOf(s, g), op);
  } catch (err) {
    if (err instanceof TabOpError) throw new UserError(op.kind === "move" ? "invalid" : "not_found", err.message);
    throw err;
  }
}

export function addGroup(s: ProjectSession, name: string, tabs: Tabs): TabGroup {
  const clean = checkName(s, name);
  let id: string;
  do id = randomBytes(4).toString("hex");
  while (s.groups.some((g) => g.id === id));
  const scroll = Object.fromEntries(tabs.tabs.flatMap((t) => (s.scroll[key(t)] !== undefined ? [[key(t), s.scroll[key(t)]!]] : [])));
  // A group made from the shown tabs keeps every one of them, the preview too.
  const g = newGroup(id, clean, { ...tabs, preview: null }, scroll);
  s.groups.push(g);
  return g;
}

export function renameGroup(s: ProjectSession, g: TabGroup, name: string): void {
  notDefault(g, "renamed");
  g.name = checkName(s, name, g);
}

/** Never touches files. Removing the shown group shows Default. */
export function removeGroup(s: ProjectSession, g: TabGroup): void {
  notDefault(g, "deleted");
  if (g.id === s.group) switchGroup(s, DEFAULT_GROUP);
  s.groups = s.groups.filter((o) => o !== g);
}

/** Position counts from 1; Default stays first. */
export function moveGroup(s: ProjectSession, g: TabGroup, position: number): void {
  notDefault(g, "moved");
  const last = s.groups.length;
  if (!Number.isInteger(position) || position < 2 || position > last) {
    throw new UserError("invalid", last === 2 ? "There is only one group to move." : `The position must be 2 to ${last}. Default is always 1.`);
  }
  s.groups = s.groups.filter((o) => o !== g);
  s.groups.splice(position - 1, 0, g);
}

/** Unlocking the shown group keeps what is shown. */
export function lockGroup(s: ProjectSession, g: TabGroup, locked: boolean): void {
  notDefault(g, "locked");
  if (g.locked === locked) return;
  g.locked = locked;
  if (!locked && g.id === s.group) saveShownTabs(s);
  if (locked) {
    // Locking saves every tab the user sees: the preview tab is kept from now.
    if (g.id === s.group) {
      s.preview = null;
      if (s.split) s.split.other.preview = null;
    }
    g.preview = null;
    if (g.split) g.split.other.preview = null;
  }
}

/** "Save these tabs to the group": every shown tab becomes a saved tab, the
 *  preview tab too. A preview opened later in a locked group is not saved
 *  until the next "save". */
export function saveShownTabs(s: ProjectSession): void {
  const g = shownGroup(s);
  s.preview = null;
  if (s.split) s.split.other.preview = null;
  Object.assign(g, copyTabs(s), { scroll: { ...s.scroll } });
  setSplit(g, copySplit(s.split));
}

/** A folder, or some files of it, left the project: their tabs leave every group. */
export function dropFolder(s: ProjectSession, folderId: string, gone: (relPath: string) => boolean = () => true): void {
  dropTabs(s, folderId, gone);
  for (const g of s.groups) dropTabs(g, folderId, gone);
}

type Holder = Tabs & { scroll: Record<string, number>; split?: Split };

/** Takes files out of the tabs of a session or a group, both sides; a second pane left with no tabs closes. */
function dropTabs(o: Holder, folderId: string, gone: (relPath: string) => boolean): void {
  const keep = (t: FileAddress): boolean => t.folderId !== folderId || !gone(t.relPath);
  const clean = (o: Tabs & Pick<PaneTabs, "scroll" | "views">): void => {
    o.tabs = o.tabs.filter(keep);
    if (o.active && !keep(o.active)) o.active = o.tabs[0] ?? null;
    Object.assign(o, tidyTabs(o));
    for (const kept of [o.scroll, o.views ?? {}]) {
      for (const k of Object.keys(kept)) if (k.startsWith(`${folderId}:`) && gone(k.slice(folderId.length + 1))) delete kept[k];
    }
  };
  clean(o);
  if (!o.split) return;
  clean(o.split.other);
  if (!o.split.other.tabs.length) delete o.split;
}

/**
 * Files deleted on disk leave the groups that are not shown, on both sides.
 * The shown group's tabs are the window's to close. A locked group keeps its
 * saved tabs: it is a list the user saved, and the file may come back (another
 * branch, the Trash). True when a group changed.
 */
export function dropDeleted(s: ProjectSession, files: readonly FileAddress[]): boolean {
  const ids = new Set(files.map(fileId));
  // The file's own tabs, and compare tabs that show it.
  const gone = (t: FileAddress): boolean => {
    if (ids.has(fileId(t))) return true;
    const pair = compareOfId(fileId(t));
    return pair !== null && comparedFiles(pair).some((id) => ids.has(id));
  };
  let changed = false;
  for (const g of s.groups) {
    if (g.id === s.group || g.locked) continue;
    const drop = [...g.tabs, ...(g.split?.other.tabs ?? [])].filter(gone);
    for (const t of drop) dropTabs(g, t.folderId, (rel) => rel === t.relPath);
    if (drop.length) changed = true;
  }
  return changed;
}

/** Which groups have this file as a tab. */
export const groupsWith = (s: ProjectSession, file: FileAddress): TabGroup[] =>
  s.groups.filter((g) => tabsOf(s, g).tabs.some((t) => sameAddress(t, file)));

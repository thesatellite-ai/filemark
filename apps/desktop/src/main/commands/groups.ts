import { statSync } from "node:fs";
import { fileId, type FileAddress, type Project, type ProjectSession, type TabGroup } from "../../shared/contract";
import type { GroupRequest } from "../../shared/requests/groups";
import { READ_KEY } from "../../shared/shelfKeys";
import { sameAddress, type TabOp, type Tabs } from "../../shared/tabOps";
import { allRead, isReadState, isUnread, type ReadState } from "../../shared/unread";
import { UserError } from "../errors";
import { foldersContaining } from "../match";
import {
  addGroup,
  DEFAULT_GROUP,
  changeTabs,
  findGroup,
  hasUnsavedTabs,
  lockGroup,
  moveGroup,
  removeGroup,
  renameGroup,
  saveShownTabs,
  setTabs,
  shownGroup,
  switchGroup,
  tabsOf,
} from "../tabGroups";
import { quote } from "./core";
import { unsavedList } from "../edit/actions";
import type { CommandContext, Handlers } from "./handlers";
import { appTabAddress, appViewName, appViewOfId, isAppTab } from "../../shared/pages";
import { isSettingsFile } from "../../shared/settingsAddress";
import { SETTINGS_FILE, settingsPath } from "../settingsFile";
import { changed as readChanged } from "../review/events";

/** One line per group, as the command line and the window list them. */
export interface GroupInfo {
  id: string;
  name: string;
  /** Its place in the list, and its ⌃ key; 1 is Default. */
  number: number;
  locked: boolean;
  shown: boolean;
  /** Both sides together during side by side. */
  tabs: number;
  /** During side by side: how many on each side; null with one side. */
  sides: { left: number; right: number } | null;
}

export interface GroupsData {
  project: string;
  projectId: string;
  shown: string;
  groups: GroupInfo[];
}

export interface TabInfo {
  path: string;
  active: boolean;
  pinned: boolean;
  preview: boolean;
  /** During side by side, the side it is on; null with one side. */
  side: "left" | "right" | null;
}

/**
 * A line of `tab list`: also says which group and which side it is in. A tab
 * that is no project file (Help, Settings, Keyboard shortcuts, settings.jsonc)
 * has its name in `page`; its path is null, or settings.jsonc's own path.
 */
export interface ListedTab extends Omit<TabInfo, "path"> {
  path: string | null;
  page: string | null;
  group: string;
}

export interface TabsData {
  project: string;
  projectId: string;
  group: GroupInfo;
  tabs: TabInfo[];
  /** A locked group shows tabs it does not keep: "group save" keeps them. */
  unsaved: boolean;
}

const sessionOf = (ctx: CommandContext, project: Project): ProjectSession => ctx.state.session(project.id).value;

/** A group's panes, each with its side: during side by side the left one first, then the right one. */
function panesOf(s: ProjectSession, g: TabGroup): { side: "left" | "right" | null; pane: Tabs }[] {
  const split = (g.id === s.group ? s : g).split;
  const active = { side: split?.side ?? null, pane: tabsOf(s, g) };
  if (!split) return [active];
  const other = { side: split.side === "left" ? ("right" as const) : ("left" as const), pane: split.other };
  return split.side === "left" ? [active, other] : [other, active];
}

// Counts the files, the tabs "group show" lists, on both sides; Settings, Help and settings.jsonc are not project files.
function info(s: ProjectSession, g: TabGroup): GroupInfo {
  const panes = panesOf(s, g).map(({ side, pane }) => ({ side, files: pane.tabs.filter((t) => !isAppTab(t)).length }));
  const count = (side: "left" | "right") => panes.find((p) => p.side === side)?.files ?? 0;
  const sides = panes.length > 1 ? { left: count("left"), right: count("right") } : null;
  return { id: g.id, name: g.name, number: s.groups.indexOf(g) + 1, locked: g.locked, shown: g.id === s.group, tabs: panes.reduce((n, p) => n + p.files, 0), sides };
}

export function groupsData(ctx: CommandContext, project: Project): GroupsData {
  const s = sessionOf(ctx, project);
  return { project: project.name, projectId: project.id, shown: s.group, groups: s.groups.map((g) => info(s, g)) };
}

function tabsData(ctx: CommandContext, project: Project, g: TabGroup): TabsData {
  const s = sessionOf(ctx, project);
  return {
    project: project.name,
    projectId: project.id,
    group: info(s, g),
    tabs: panesOf(s, g).flatMap(({ side, pane: { tabs, active, pinned, preview } }) =>
      tabs.flatMap((t) => {
        const path = ctx.pathOf(project, t);
        return path ? [{ path, active: sameAddress(t, active), pinned: pinned.some((p) => sameAddress(p, t)), preview: sameAddress(preview, t), side }] : [];
      }),
    ),
    unsaved: hasUnsavedTabs(s, g),
  };
}

/**
 * Closes tabs and names the closed ones that hold unsaved text. Closing a tab
 * does not ask: that text stays kept, and comes back when the file is opened.
 */
async function closeTabs(ctx: CommandContext, project: Project, g: TabGroup, change: TabOp): Promise<string[]> {
  const s = sessionOf(ctx, project);
  const before = tabsOf(s, g).tabs;
  // What is left, worked out here: an open window applies the change itself.
  const after = changeTabs(s, g, change).tabs;
  await changeGroupTabs(ctx, project, g, change, true);
  const kept = new Set(unsavedList(ctx, project).map((u) => fileId(u.file)));
  return before
    .filter((t) => kept.has(fileId(t)) && !after.some((a) => sameAddress(a, t)))
    .flatMap((t) => ctx.pathOf(project, t) ?? []);
}

/** Stores the change and tells the open window. */
function changed(ctx: CommandContext, project: Project, switched: boolean): void {
  const file = ctx.state.session(project.id);
  file.save();
  ctx.windows.forProject(project.id)?.send({ type: "groups-changed", session: file.value, switched });
  if (switched) ctx.windows.updateTitle(project);
}

/** Shows a group, with the window open or closed. Used by `open --group` too. */
/** Also says whether a locked group went back to its saved tabs. */
export function showGroup(ctx: CommandContext, project: Project, key: string): { group: TabGroup; savedTabsBack: boolean } {
  const s = sessionOf(ctx, project);
  const g = findGroup(s, key);
  const switched = switchGroup(s, g.id);
  if (switched) changed(ctx, project, true);
  return { group: g, savedTabsBack: switched !== false && switched.savedTabsBack };
}

/** A file of this project, or of the one that holds it when no project is named. */
function fileOf(ctx: CommandContext, path: string, projectKey?: string): { project: Project; address: FileAddress } {
  // The window names a page tab (Settings) or a compare tab by its id, which is no path.
  const app = projectKey === undefined || !appViewOfId(path) ? null : appTabAddress(path);
  if (app) return { project: ctx.find(projectKey!), address: app };
  if (projectKey === undefined) return ctx.locate(path);
  const project = ctx.find(projectKey);
  const match = foldersContaining([project], path).find((m) => m.relPath !== "");
  if (!match) throw new UserError("not_found", `${path} is not in project "${project.name}".`);
  return { project, address: { folderId: match.folder.id, relPath: match.relPath } };
}

/** Changes the tabs of a group. The shown group of an open window changes in
 *  the window, so what the user sees and what is saved stay one thing. */
async function changeGroupTabs(ctx: CommandContext, project: Project, g: TabGroup, op: TabOp, remember: boolean): Promise<void> {
  const file = ctx.state.session(project.id);
  const s = file.value;
  const next = changeTabs(s, g, op); // checks the change, with a message the user can act on
  if (g.id === s.group && ctx.windows.isOpen(project.id)) {
    await ctx.ask(project, { ask: "tabs.change", group: g.id, op, remember });
    return;
  }
  setTabs(s, g, next);
  changed(ctx, project, false);
}

/**
 * A locked group keeps its saved tabs until "group save". So a tab can be put
 * in or taken out only where the window shows it, as an unsaved change. Any
 * other change would either rewrite the saved tabs or be lost when the group
 * opens, so it is refused with the steps that work.
 */
function checkLocked(ctx: CommandContext, project: Project, g: TabGroup): void {
  if (!g.locked) return;
  const s = sessionOf(ctx, project);
  const open = ctx.windows.isOpen(project.id);
  if (g.id === s.group && open) return;
  const p = quote(project.name);
  const steps = [
    ...(open ? [] : [`filemark project open ${p} --background`]),
    ...(g.id === s.group ? [] : [`filemark group open ${s.groups.indexOf(g) + 1} --project ${p}`]),
  ];
  throw new UserError(
    "invalid",
    `${g.name} is locked: its tabs change only while the window shows it, and "filemark group save" keeps the change. First run: ${steps.join(", then ")}. Make the change, then run: filemark group save --project ${p}`,
  );
}

/** Locking or saving the shown group keeps its preview tabs as normal tabs.
 *  An open window holds the shown tabs, so the change is made there first. */
async function keepShownPreview(ctx: CommandContext, project: Project): Promise<void> {
  if (ctx.windows.isOpen(project.id)) await ctx.ask(project, { ask: "tabs.keep-preview" });
}

function addressesIn(ctx: CommandContext, project: Project, paths: string[]): FileAddress[] {
  const out: FileAddress[] = [];
  for (const path of paths) {
    const { address } = fileOf(ctx, path, project.id);
    if (!out.some((a) => sameAddress(a, address))) out.push(address);
  }
  return out;
}

/** What was read in a project. Before the window first kept track, nothing
 *  counts as unread: the window starts the same way. */
function readStateOf(ctx: CommandContext, project: Project): ReadState {
  const stored = ctx.state.shelf(project.id).value[READ_KEY];
  return isReadState(stored) ? stored : { since: Date.now(), read: {} };
}

export const groupsHandlers: Handlers<GroupRequest> = {
  "group.list": (r, ctx) => groupsData(ctx, ctx.find(r.project)),

  "group.show"(r, ctx) {
    const project = ctx.find(r.project);
    return tabsData(ctx, project, findGroup(sessionOf(ctx, project), r.group));
  },

  "group.add"(r, ctx) {
    const project = ctx.find(r.project);
    const s = sessionOf(ctx, project);
    const files = addressesIn(ctx, project, r.files);
    // A preview tab copied to a new group is kept there.
    const base = r.fromTabs ? { tabs: [...s.tabs], active: s.active, pinned: s.pinned } : { tabs: [], active: null, pinned: [] };
    for (const f of files) if (!base.tabs.some((t) => sameAddress(t, f))) base.tabs.push(f);
    const g = addGroup(s, r.name, { ...base, active: base.active ?? base.tabs[0] ?? null, preview: null });
    changed(ctx, project, r.open && switchGroup(s, g.id) !== false);
    return { ...groupsData(ctx, project), group: info(s, g) };
  },

  "group.open"(r, ctx) {
    const project = ctx.find(r.project);
    const { group, savedTabsBack } = showGroup(ctx, project, r.group);
    return { ...groupsData(ctx, project), group: info(sessionOf(ctx, project), group), savedTabsBack };
  },

  "group.rename"(r, ctx) {
    const project = ctx.find(r.project);
    const s = sessionOf(ctx, project);
    const g = findGroup(s, r.group);
    renameGroup(s, g, r.name);
    changed(ctx, project, false);
    return { ...groupsData(ctx, project), group: info(s, g) };
  },

  "group.remove"(r, ctx) {
    const project = ctx.find(r.project);
    const s = sessionOf(ctx, project);
    const g = findGroup(s, r.group);
    const wasShown = g.id === s.group;
    removeGroup(s, g);
    changed(ctx, project, wasShown);
    return { ...groupsData(ctx, project), removed: g.name };
  },

  "group.move"(r, ctx) {
    const project = ctx.find(r.project);
    const s = sessionOf(ctx, project);
    const g = findGroup(s, r.group);
    moveGroup(s, g, r.position);
    changed(ctx, project, false);
    return { ...groupsData(ctx, project), group: info(s, g) };
  },

  async "group.lock"(r, ctx) {
    const project = ctx.find(r.project);
    const before = sessionOf(ctx, project);
    const target = findGroup(before, r.group);
    if (r.locked && !target.locked && target.id === before.group && target.id !== DEFAULT_GROUP) await keepShownPreview(ctx, project);
    // The window saves the session while it answers: read it again.
    const s = sessionOf(ctx, project);
    const g = findGroup(s, r.group);
    lockGroup(s, g, r.locked);
    changed(ctx, project, false);
    return { ...groupsData(ctx, project), group: info(s, g) };
  },

  async "group.save"(r, ctx) {
    const project = ctx.find(r.project);
    await keepShownPreview(ctx, project);
    const s = sessionOf(ctx, project);
    saveShownTabs(s);
    changed(ctx, project, false);
    return { ...groupsData(ctx, project), group: info(s, shownGroup(s)), saved: true };
  },

  // The answer stays a plain list, as in version 0.1.0; each tab also says its group and side.
  "tab.list"(r, ctx): ListedTab[] {
    const project = ctx.find(r.project);
    const s = sessionOf(ctx, project);
    const g = r.group === undefined ? shownGroup(s) : findGroup(s, r.group);
    // Both sides during side by side, left first; each tab says its side.
    return panesOf(s, g).flatMap(({ side, pane: { tabs, active, pinned, preview } }) =>
      tabs.flatMap((t): ListedTab[] => {
        const page = appViewName(fileId(t));
        const named = page ? { path: null, page } : isSettingsFile(t) ? { path: settingsPath(ctx.state.home), page: SETTINGS_FILE } : { path: ctx.pathOf(project, t), page: null };
        // A file of a folder that left the project has no path any more, as in tabsData.
        if (named.path === null && named.page === null) return [];
        return [{ ...named, active: sameAddress(t, active), pinned: pinned.some((p) => sameAddress(p, t)), preview: sameAddress(preview, t), group: g.name, side }];
      }),
    );
  },

  async "tab.show"(r, ctx) {
    const { project, address } = fileOf(ctx, r.path, r.project);
    const g = shownGroup(sessionOf(ctx, project));
    await changeGroupTabs(ctx, project, g, { kind: r.preview ? "preview" : "show", file: address }, false);
    return tabsData(ctx, project, g);
  },

  async "tab.pin"(r, ctx) {
    const { project, address } = fileOf(ctx, r.path, r.project);
    const g = shownGroup(sessionOf(ctx, project));
    await changeGroupTabs(ctx, project, g, { kind: "pin", file: address, pinned: r.pinned }, false);
    return tabsData(ctx, project, g);
  },

  async "tab.step"(r, ctx) {
    const project = ctx.find(r.project);
    const g = shownGroup(sessionOf(ctx, project));
    await changeGroupTabs(ctx, project, g, { kind: "step", step: r.step }, false);
    return tabsData(ctx, project, g);
  },

  async "tab.close"(r, ctx) {
    const { project, address } = fileOf(ctx, r.path, r.project);
    const s = sessionOf(ctx, project);
    if (!s.tabs.some((t) => sameAddress(t, address))) throw new UserError("not_found", `No open tab for ${r.path} in project "${project.name}".`);
    const unsavedKept = await closeTabs(ctx, project, shownGroup(s), { kind: "close", file: address });
    return { ...tabsData(ctx, project, shownGroup(s)), path: r.path, unsavedKept };
  },

  async "tab.close.others"(r, ctx) {
    const project = ctx.find(r.project);
    const keep = r.keep === undefined ? null : fileOf(ctx, r.keep, project.id).address;
    const g = shownGroup(sessionOf(ctx, project));
    const unsavedKept = await closeTabs(ctx, project, g, { kind: "close-others", file: keep });
    return { ...tabsData(ctx, project, g), unsavedKept };
  },

  async "tab.close.right"(r, ctx) {
    const project = ctx.find(r.project);
    const s = sessionOf(ctx, project);
    const from = r.from === undefined ? s.active : fileOf(ctx, r.from, project.id).address;
    if (!from) throw new UserError("not_found", `No tab is shown in project "${project.name}".`);
    const unsavedKept = await closeTabs(ctx, project, shownGroup(s), { kind: "close-right", file: from });
    return { ...tabsData(ctx, project, shownGroup(s)), unsavedKept };
  },

  async "tab.close.all"(r, ctx) {
    const project = ctx.find(r.project);
    const g = shownGroup(sessionOf(ctx, project));
    const unsavedKept = await closeTabs(ctx, project, g, { kind: "close-all" });
    return { ...tabsData(ctx, project, g), unsavedKept };
  },

  async "tab.reopen"(r, ctx) {
    const project = ctx.find(r.project);
    await ctx.ask(project, { ask: "tab.reopen" });
    return tabsData(ctx, project, shownGroup(sessionOf(ctx, project)));
  },

  async "tab.move"(r, ctx) {
    const { project, address } = fileOf(ctx, r.path, r.project);
    const s = sessionOf(ctx, project);
    // Any group, shown or not: the view stays as it is.
    const from = r.from === undefined ? shownGroup(s) : findGroup(s, r.from);
    if (r.group === undefined) {
      if (r.position === undefined) throw new UserError("invalid", "Say where to: a position or a group.");
      checkLocked(ctx, project, from);
      await changeGroupTabs(ctx, project, from, { kind: "move", file: address, position: r.position }, false);
      return tabsData(ctx, project, from);
    }
    const to = findGroup(s, r.group);
    if (to === from) throw new UserError("invalid", `The tab is already in "${to.name}".`);
    changeTabs(s, from, { kind: "close", file: address }); // it must be a tab here
    checkLocked(ctx, project, from);
    checkLocked(ctx, project, to);
    await changeGroupTabs(ctx, project, to, { kind: "add", file: address }, false);
    await changeGroupTabs(ctx, project, from, { kind: "close", file: address }, false);
    return { ...tabsData(ctx, project, to), from: tabsData(ctx, project, from) };
  },

  // Like group add --no-open for one file: the tab is added, what the window shows stays.
  async "tab.add"(r, ctx) {
    const { project, address } = fileOf(ctx, r.path, r.project);
    // A tab for a file that is not there would only show an error later.
    if (!statSync(r.path, { throwIfNoEntry: false })?.isFile()) throw new UserError("not_found", `There is no file ${r.path}. Write it first, then add it.`);
    const s = sessionOf(ctx, project);
    const to = r.group === undefined ? shownGroup(s) : findGroup(s, r.group);
    checkLocked(ctx, project, to);
    await changeGroupTabs(ctx, project, to, { kind: "add", file: address }, false);
    return tabsData(ctx, project, to);
  },

  async "tab.copy"(r, ctx) {
    const { project, address } = fileOf(ctx, r.path, r.project);
    const to = findGroup(sessionOf(ctx, project), r.group);
    checkLocked(ctx, project, to);
    await changeGroupTabs(ctx, project, to, { kind: "add", file: address }, false);
    return tabsData(ctx, project, to);
  },
  async "file.unread"(r, ctx) {
    const project = ctx.find(r.project);
    const state = readStateOf(ctx, project);
    const files = (await ctx.files(project)).filter(({ entry }) => isUnread(entry, state)).map(({ path }) => path);
    return { project: project.name, files };
  },

  async "file.mark-read"(r, ctx) {
    const project = ctx.find(r.project);
    const wanted = r.paths.map((path) => fileOf(ctx, path, project.id).address);
    const onDisk = await ctx.files(project);
    const marked = r.paths.length === 0 ? onDisk : onDisk.filter(({ entry }) => wanted.some((a) => sameAddress(a, entry)));
    if (r.paths.length > marked.length) {
      const missing = r.paths.find((_, i) => !marked.some(({ entry }) => sameAddress(wanted[i]!, entry)));
      throw new UserError("not_found", `File not found in project "${project.name}": ${missing}`);
    }
    // The open window keeps what was read in memory and would write over a
    // change made behind its back, so it makes the change itself.
    if (ctx.windows.isOpen(project.id)) await ctx.ask(project, { ask: "read.mark", files: r.paths.length ? wanted : null });
    else {
      const shelf = ctx.state.shelf(project.id);
      let state = readStateOf(ctx, project);
      if (r.paths.length === 0) state = allRead(onDisk.map(({ entry }) => entry));
      else for (const { entry } of marked) state.read[fileId(entry)] = entry.mtimeMs;
      shelf.value[READ_KEY] = state;
      shelf.save();
      readChanged(project.id);
    }
    return { project: project.name, files: marked.map(({ path }) => path), all: r.paths.length === 0 };
  },
};

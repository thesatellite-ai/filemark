import { useLibrary, type LibraryFile } from "@/app/store";
import { fileId, type ProjectSession, type TabGroup } from "../../shared/contract";
import type { GroupRequest } from "../../shared/requests/groups";
import { appViewOfId } from "../../shared/pages";
import { attempt, bridge } from "./bridge";
import { canLeave } from "./editor/closeGuard";
import { openTabIds } from "./editor/editing";
import { useGroups } from "./groupState";
import { saveSession, showTabs } from "./library";
import { takeSplit } from "./split";

/**
 * What the window does with tab groups. The main process owns them: every
 * change goes there, the same way the command line sends it, and comes back
 * as a "groups-changed" event.
 */

/** Main reported new groups, or shows another one. */
export function groupsChanged(session: ProjectSession, switched: boolean): void {
  useGroups.setState({ groups: session.groups, current: session.group });
  if (switched) {
    takeSplit(session);
    showTabs(session, { scroll: session.scroll, remember: false });
  }
}

/** The window's project is filled in by the main process. */
type Request = GroupRequest extends infer R ? (R extends { project: string } ? Omit<R, "project"> : R) : never;

/** Sends a change; the tabs shown now are saved first, so main has them.
 *  Undefined when it failed; the user was told why. */
async function send<T = unknown>(request: Request): Promise<T | undefined> {
  await attempt(saveSession());
  return (await attempt(bridge.groups({ project: "", ...request } as GroupRequest))) as T | undefined;
}

const done = async (work: Promise<unknown>): Promise<boolean> => (await work) !== undefined;

/** Number of tabs: the shown group's are the ones on screen. */
export function tabCount(group: TabGroup): number {
  return group.id === useGroups.getState().current ? useLibrary.getState().openTabs.length : group.tabs.length;
}

/** Always sent, even for the group that seems shown: earlier switches may
 *  still be on their way. Main does nothing for the group it shows. */
export const openGroup = (group: TabGroup): void => void openGroupAfterAsking(group);

/** Unsaved text in tabs the other group does not have is asked about first. */
async function openGroupAfterAsking(group: TabGroup): Promise<void> {
  const there = [...group.tabs, ...(group.split?.other.tabs ?? [])].map(fileId);
  if (group.id !== useGroups.getState().current && !(await canLeave([...openTabIds()], "group", new Set(there)))) return;
  await send({ cmd: "group.open", group: group.id });
}

export const newGroup = (name: string, fromTabs: boolean): Promise<boolean> => done(send({ cmd: "group.add", name, fromTabs, files: [], open: true }));

export const renameGroup = (group: TabGroup, name: string): Promise<boolean> =>
  name.trim() === group.name ? Promise.resolve(true) : done(send({ cmd: "group.rename", group: group.id, name }));

export const lockGroup = (group: TabGroup, locked: boolean): Promise<boolean> => done(send({ cmd: "group.lock", group: group.id, locked }));

export const saveTabsToGroup = (): Promise<boolean> => done(send({ cmd: "group.save" }));

/** One step left or right; Default stays first. */
export function moveGroup(group: TabGroup, step: 1 | -1): void {
  const position = useGroups.getState().groups.indexOf(group) + 1 + step;
  void send({ cmd: "group.move", group: group.id, position });
}

export const canMoveGroup = (group: TabGroup | undefined, step: 1 | -1): boolean => {
  const { groups } = useGroups.getState();
  const at = group ? groups.indexOf(group) : -1;
  return at > 0 && at + step > 0 && at + step < groups.length;
};

/** Asks first when the group has tabs. Files are never touched. */
export async function deleteGroup(group: TabGroup): Promise<void> {
  const count = tabCount(group);
  const tabs = count === 1 ? "1 tab" : `${count} tabs`;
  if (count > 0 && !confirm(`Delete the group "${group.name}" and its ${tabs}?\n\nThe files are not touched.`)) return;
  await send({ cmd: "group.remove", group: group.id });
}

/** Where the file is on disk, the way the command line names it. */
function pathOf(file: LibraryFile): string {
  const root = file.folderId ? useLibrary.getState().folders[file.folderId]?.rootPath : undefined;
  return root ? `${root.replace(/\/$/, "")}/${file.path}` : file.path;
}

/** A tab as the group actions take it: a file, or a page such as Settings. */
export interface TabRef {
  id: string;
  name: string;
}

/** How the main process names a tab: the file's path, or the id of a page or compare tab. */
function tabPath(tab: TabRef): string | null {
  if (appViewOfId(tab.id)) return tab.id;
  const file = useLibrary.getState().files[tab.id];
  return file ? pathOf(file) : null;
}

export function moveTabToGroup(tab: TabRef, group: TabGroup): void {
  const path = tabPath(tab);
  if (path) void send({ cmd: "tab.move", path, group: group.id });
}

export function copyTabToGroup(tab: TabRef, group: TabGroup): void {
  const path = tabPath(tab);
  if (path) void send({ cmd: "tab.copy", path, group: group.id });
}

/** A new group with just this tab. Moving takes it out of the shown group. */
export async function tabToNewGroup(tab: TabRef, name: string, move: boolean): Promise<void> {
  const path = tabPath(tab);
  if (!path) return;
  const made = await send<{ group: { id: string } }>({ cmd: "group.add", name, fromTabs: false, files: [path], open: false });
  if (made && move) await send({ cmd: "tab.move", path, group: made.group.id });
}

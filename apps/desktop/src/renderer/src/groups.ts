import { useLibrary, type LibraryFile } from "@/app/store";
import type { ProjectSession, TabGroup } from "../../shared/contract";
import type { GroupRequest } from "../../shared/requests/groups";
import { attempt, bridge } from "./bridge";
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
export const openGroup = (group: TabGroup): void => void send({ cmd: "group.open", group: group.id });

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

export function moveTabToGroup(file: LibraryFile, group: TabGroup): void {
  void send({ cmd: "tab.move", path: pathOf(file), group: group.id });
}

export function copyTabToGroup(file: LibraryFile, group: TabGroup): void {
  void send({ cmd: "tab.copy", path: pathOf(file), group: group.id });
}

/** A new group with just this tab. Moving takes it out of the shown group. */
export async function tabToNewGroup(file: LibraryFile, name: string, move: boolean): Promise<void> {
  const path = pathOf(file);
  const made = await send<{ group: { id: string } }>({ cmd: "group.add", name, fromTabs: false, files: [path], open: false });
  if (made && move) await send({ cmd: "tab.move", path, group: made.group.id });
}

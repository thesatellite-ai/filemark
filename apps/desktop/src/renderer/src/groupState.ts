import { create } from "zustand";
import type { TabGroup } from "../../shared/contract";

/** The project's tab groups as the main process last reported them. The tabs
 *  of the shown group are the shell's own open tabs, not `groups[i].tabs`. */
interface GroupState {
  groups: TabGroup[];
  /** Id of the shown group. Every save of the tabs is sent with it. */
  current: string;
  /** File ids of the shown group's pinned tabs, which come first. */
  pinned: string[];
  /** File id of the shown group's preview tab. */
  preview: string | null;
}

export const useGroups = create<GroupState>(() => ({ groups: [], current: "default", pinned: [], preview: null }));

export const shownGroup = (s: GroupState = useGroups.getState()): TabGroup | undefined => s.groups.find((g) => g.id === s.current);

import { getHost } from "@/app/host";
import { useLibrary } from "@/app/store";
import type { TabGroup } from "../../shared/contract";
import type { Command } from "./commands";
import { groupKey, groupKeyOf } from "./groupKeys";
import { shownGroup, useGroups } from "./groupState";
import {
  canMoveGroup,
  copyTabToGroup,
  deleteGroup,
  lockGroup,
  moveGroup,
  moveTabToGroup,
  newGroup,
  openGroup,
  renameGroup,
  saveTabsToGroup,
  tabCount,
  tabToNewGroup,
  type TabRef,
} from "./groups";
import type { Choice, ListPage, Page } from "./palette";
import { closeTabsToRight, hasTabsToRight, isPinned, isPreview, keepTab, pinTab } from "./tabActions";
import { showTabSwitcher } from "./TabSwitcher";
import { markRead, useUnread } from "./unread";

/** The ids of the ⌃1 … ⌃9 and ⌥⌘1 … ⌥⌘9 keys; keys.ts gives the keys to them. */
export const GROUP_KEYS_ID = "go-to-group";
export const GROUP_KEYS_ALT_ID = "go-to-group-alt";

/** Shows the group of a ⌃ or ⌥⌘ digit. */
function goToGroup(e?: KeyboardEvent): void {
  const key = e && groupKeyOf(e);
  const group = key ? groups()[key.number - 1] : undefined;
  if (group) openGroup(group);
}

const groups = (): TabGroup[] => useGroups.getState().groups;
const several = (): boolean => groups().length > 1;
const shown = (): TabGroup | undefined => shownGroup();
const isOwn = (): boolean => (shown()?.id ?? "default") !== "default";
/** The shown tab: a file, or a page such as Settings, which can be pinned and moved too. */
const activeFile = (): TabRef | undefined => {
  const { activeFileId, files } = useLibrary.getState();
  const page = activeFileId ? getHost().pages?.tabOf(activeFileId) : null;
  return activeFileId ? (files[activeFileId] ?? (page ? { id: activeFileId, name: page.name } : undefined)) : undefined;
};

/** "3 tabs, locked" */
function about(group: TabGroup): string {
  const count = tabCount(group);
  return `${count} tab${count === 1 ? "" : "s"}${group.locked ? ", locked" : ""}`;
}

/** Each group, with the shown one marked. */
function groupsPage(placeholder: string, pick: (group: TabGroup) => Pick<Choice, "run" | "page">, which = groups, more: () => Choice[] = () => []): ListPage {
  return {
    placeholder,
    empty: "No group with that name.",
    load: () => [
      ...which().map((g) => ({
        id: g.id,
        title: g.name,
        detail: about(g),
        mark: g.id === useGroups.getState().current ? "shown" : undefined,
        keys: groupKey(groups().indexOf(g) + 1) ? [groupKey(groups().indexOf(g) + 1)!] : undefined,
        ...pick(g),
      })),
      ...more(),
    ],
  };
}

const namePage = (prompt: string, value: string, submit: (name: string) => void): Page => ({ prompt, value, submit });

/** Move or copy the shown file: to a group, or to a new one. */
function tabToGroupPage(move: boolean): Page {
  const file = activeFile()!;
  const verb = move ? "Move" : "Copy";
  return groupsPage(
    `${verb} "${file.name}" to group…`,
    (g) => ({ run: () => (move ? moveTabToGroup(file, g) : copyTabToGroup(file, g)) }),
    () => groups().filter((g) => g.id !== useGroups.getState().current),
    () => [
      {
        id: "new",
        title: "New group…",
        group: "Actions",
        always: true,
        page: () => namePage(`Name of the new group for "${file.name}"`, "", (name) => void tabToNewGroup(file, name, move)),
      },
    ],
  );
}

/** Entries of the command palette for tab groups. The group button's menu
 *  runs these too, so each action exists once. */
export const GROUP_COMMANDS: Command[] = [
  {
    id: "switch-group",
    title: "Switch group…",
    group: "Tabs",
    keywords: ["tab group", "change", "go to"],
    when: several,
    page: () => groupsPage("Switch to group…", (g) => ({ run: () => openGroup(g) })),
  },
  { id: GROUP_KEYS_ID, title: "Go to tab group 1 to 9", group: "Tabs", listed: false, shortcut: "groupKeysCtrl", run: goToGroup },
  { id: GROUP_KEYS_ALT_ID, title: "Go to tab group 1 to 9 (second keys)", group: "Tabs", listed: false, shortcut: "groupKeysAltCmd", run: goToGroup },
  {
    id: "new-group",
    title: "New group…",
    group: "Tabs",
    keywords: ["tab group", "add", "create", "empty"],
    page: () => namePage("Name of the new group. It starts empty.", "", (name) => void newGroup(name, false)),
  },
  {
    id: "new-group-from-tabs",
    title: "Save tabs as a new group…",
    group: "Tabs",
    keywords: ["tab group", "copy", "create"],
    when: () => useLibrary.getState().openTabs.length > 0,
    page: () => namePage("Name of the new group. It starts with a copy of these tabs.", "", (name) => void newGroup(name, true)),
  },
  {
    id: "rename-group",
    title: "Rename group…",
    group: "Tabs",
    keywords: ["tab group", "name"],
    when: isOwn,
    page: () => {
      const group = shown()!;
      return namePage(`New name for "${group.name}"`, group.name, (name) => void renameGroup(group, name));
    },
  },
  {
    id: "delete-group",
    title: "Delete group…",
    group: "Tabs",
    keywords: ["tab group", "remove"],
    when: several,
    page: () => groupsPage("Delete group…", (g) => ({ run: () => deleteGroup(g) }), () => groups().filter((g) => g.id !== "default")),
  },
  {
    id: "lock-group",
    title: () => (shown()?.locked ? "Unlock this group" : "Lock this group"),
    group: "Tabs",
    keywords: ["tab group", "lock or unlock this group", "keep", "pin"],
    when: isOwn,
    run: () => void lockGroup(shown()!, !shown()!.locked),
  },
  {
    id: "save-group-tabs",
    title: "Save these tabs to the group",
    group: "Tabs",
    keywords: ["tab group", "locked", "update"],
    when: () => shown()?.locked ?? false,
    run: () => void saveTabsToGroup(),
  },
  {
    id: "move-group-left",
    title: "Move group left",
    group: "Tabs",
    keywords: ["tab group", "order"],
    when: () => canMoveGroup(shown(), -1),
    run: () => moveGroup(shown()!, -1),
  },
  {
    id: "move-group-right",
    title: "Move group right",
    group: "Tabs",
    keywords: ["tab group", "order"],
    when: () => canMoveGroup(shown(), 1),
    run: () => moveGroup(shown()!, 1),
  },
  {
    id: "pin-tab",
    title: () => (isPinned(activeFile()?.id ?? "") ? "Unpin this tab" : "Pin this tab"),
    group: "Tabs",
    keywords: ["pin or unpin this tab", "keep", "stick", "left"],
    when: () => activeFile() !== undefined,
    run: () => pinTab(activeFile()!.id, !isPinned(activeFile()!.id)),
  },
  {
    id: "keep-preview-tab",
    title: "Keep this tab open",
    group: "Tabs",
    keywords: ["preview", "slanted", "keep editor"],
    when: () => isPreview(activeFile()?.id ?? ""),
    run: () => keepTab(activeFile()!.id),
  },
  {
    id: "mark-all-read",
    title: "Mark all as read",
    group: "File",
    keywords: ["unread", "dots", "changed"],
    when: () => useUnread.getState().ids.size > 0,
    run: () => markRead(null),
  },
  {
    id: "close-tabs-right",
    title: "Close tabs to the right",
    group: "Tabs",
    keywords: ["close others"],
    when: () => hasTabsToRight(),
    run: () => closeTabsToRight(),
  },
  {
    id: "switch-tab-by-use",
    title: "Switch to the tab used before",
    group: "Tabs",
    keywords: ["last used", "recent tabs", "previous", "most recently used"],
    alsoKeys: ["⌃Tab"],
    when: () => useLibrary.getState().openTabs.length > 1,
    run: showTabSwitcher,
  },
  {
    id: "move-tab-to-group",
    title: "Move this tab to group…",
    group: "Tabs",
    keywords: ["tab group"],
    when: () => activeFile() !== undefined,
    page: () => tabToGroupPage(true),
  },
  {
    id: "copy-tab-to-group",
    title: "Copy this tab to group…",
    group: "Tabs",
    keywords: ["tab group"],
    when: () => activeFile() !== undefined,
    page: () => tabToGroupPage(false),
  },
];

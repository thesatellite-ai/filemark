import type { FileAddress } from "../contract";
import type { TabOp } from "../tabOps";

/** Tab groups and tabs. `group` is a name, a number (1 is Default) or an id. */
export type GroupRequest =
  /** A FILE is a path. With `project` it is looked up in that project only. */
  | { cmd: "group.list"; project: string }
  | { cmd: "group.show"; project: string; group: string }
  /** `files` are paths; `fromTabs` copies the shown tabs first. */
  | { cmd: "group.add"; project: string; name: string; fromTabs: boolean; files: string[]; open: boolean }
  | { cmd: "group.open"; project: string; group: string }
  | { cmd: "group.rename"; project: string; group: string; name: string }
  | { cmd: "group.remove"; project: string; group: string }
  | { cmd: "group.move"; project: string; group: string; position: number }
  | { cmd: "group.lock"; project: string; group: string; locked: boolean }
  | { cmd: "group.save"; project: string }
  | { cmd: "tab.list"; project: string; group?: string }
  /** `preview` opens any file of the project in the preview tab. */
  | { cmd: "tab.show"; path: string; project?: string; preview?: boolean }
  | { cmd: "tab.pin"; path: string; project?: string; pinned: boolean }
  | { cmd: "tab.step"; project: string; step: 1 | -1 }
  | { cmd: "tab.close"; path: string; project?: string }
  /** `keep` is a path; left out keeps the shown tab. */
  | { cmd: "tab.close.others"; project: string; keep?: string }
  | { cmd: "tab.close.all"; project: string }
  /** `from` is a path; left out closes right of the shown tab. */
  | { cmd: "tab.close.right"; project: string; from?: string }
  | { cmd: "tab.reopen"; project: string }
  | { cmd: "tab.move"; path: string; project?: string; position?: number; group?: string; from?: string }
  | { cmd: "tab.copy"; path: string; project?: string; group: string }
  /** Adds a tab without showing it; `group` left out is the shown group. */
  | { cmd: "tab.add"; path: string; project?: string; group?: string }
  | { cmd: "file.unread"; project: string }
  /** No `paths` marks every file of the project as read. */
  | { cmd: "file.mark-read"; project: string; paths: string[] };

export type GroupWindowRequest =
  /** Change the tabs the window shows, if it still shows `group`. `remember`
   *  keeps closed tabs for "Reopen closed tab". */
  | { ask: "tabs.change"; group: string; op: TabOp; remember: boolean }
  /** Reopens the last tab closed in the shown group. */
  | { ask: "tab.reopen" }
  /** The preview tabs of the shown group, on both sides, stay open as normal
   *  tabs: the group is being locked or saved. */
  | { ask: "tabs.keep-preview" }
  /** Marks files as read in the window, which keeps what was read in memory;
   *  null marks all. */
  | { ask: "read.mark"; files: FileAddress[] | null };

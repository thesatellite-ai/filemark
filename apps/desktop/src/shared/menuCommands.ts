/**
 * Commands that are also in the Mac menu bar. The menu takes the title and the
 * key from here, and the window's list of commands builds on the same entries.
 *
 * Keys are written like the extension's shortcut settings: physical key codes
 * with "Mod+" (⌘), "Alt+" and "Shift+" in front.
 */
export interface MenuCommand {
  id: string;
  title: string;
  codes: string[];
}

const command = <Id extends string>(id: Id, title: string, ...codes: string[]) => ({ id, title, codes });

export const MENU_COMMANDS = {
  newProject: command("new-project", "New project…", "Mod+KeyN"),
  openFolder: command("open-folder", "Open folder as project…", "Mod+KeyO"),
  switchProject: command("switch-project", "Switch project…", "Mod+KeyP"),
  allProjects: command("all-projects", "Show all projects", "Mod+Shift+KeyO"),
  addFolder: command("add-folder", "Add folder to this project…"),
  close: command("close", "Close tab", "Mod+KeyW"),
  reopenTab: command("reopen-tab", "Reopen closed tab", "Mod+Shift+KeyT"),
  closeWindow: command("close-window", "Close window", "Mod+Shift+KeyW"),
  settings: command("settings", "Settings…", "Mod+Comma"),
  palette: command("palette", "Command palette…", "Mod+Shift+KeyP"),
  reload: command("reload", "Reload window", "Mod+KeyR"),
  rescan: command("rescan", "Rescan folders"),
  zoomIn: command("zoom-in", "Zoom in", "Mod+Equal", "Mod+Shift+Equal"),
  zoomOut: command("zoom-out", "Zoom out", "Mod+Minus"),
  zoomReset: command("zoom-reset", "Actual size", "Mod+Digit0"),
  fullScreen: command("full-screen", "Toggle Mac full screen"),
  devTools: command("dev-tools", "Toggle developer tools", "Mod+Alt+KeyI"),
  help: command("help", "Filemark help", "Mod+Slash"),
  shortcuts: command("help-shortcuts", "Keyboard shortcuts"),
  website: command("website", "Open the Filemark website"),
  issue: command("report-issue", "Report an issue"),
} satisfies Record<string, MenuCommand>;

/** Things only the main process can do to a window. */
export type WindowAction = "close" | "reload" | "zoom-in" | "zoom-out" | "zoom-reset" | "full-screen" | "dev-tools";

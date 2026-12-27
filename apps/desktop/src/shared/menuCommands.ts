/**
 * Commands that are also in the Mac menu bar. The menu takes the title and the
 * key from here, and the window's list of commands builds on the same entries.
 *
 * Keys are written like the extension's shortcut settings: physical key codes
 * with "Ctrl+" (⌃), "Mod+" (⌘), "Alt+" and "Shift+" in front.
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
  goToFile: command("go-to-file", "Go to file…", "Mod+KeyP"),
  // ⌃R as in VS Code's recent projects; ⌘P went to files on 2026-12-26.
  switchProject: command("switch-project", "Switch project…", "Ctrl+KeyR"),
  allProjects: command("all-projects", "Show all projects", "Mod+Shift+KeyO"),
  addFolder: command("add-folder", "Add folder to this project…"),
  addFromGithub: command("add-from-github", "Add from GitHub…"),
  close: command("close", "Close tab", "Mod+KeyW"),
  reopenTab: command("reopen-tab", "Reopen closed tab", "Mod+Shift+KeyT"),
  back: command("back", "Go back", "Mod+BracketLeft"),
  forward: command("forward", "Go forward", "Mod+BracketRight"),
  exportImages: command("export-images", "Export all images as PNG…"),
  closeWindow: command("close-window", "Close window", "Mod+Shift+KeyW"),
  settings: command("settings", "Settings…", "Mod+Comma"),
  palette: command("palette", "Command palette…", "Mod+Shift+KeyP"),
  scrollTogether: command("side-scroll-together", "Scroll the sides together"),
  reload: command("reload", "Reload window", "Mod+KeyR"),
  rescan: command("rescan", "Rescan folders"),
  zoomIn: command("zoom-in", "Zoom in", "Mod+Equal", "Mod+Shift+Equal"),
  zoomOut: command("zoom-out", "Zoom out", "Mod+Minus"),
  zoomReset: command("zoom-reset", "Actual size", "Mod+Digit0"),
  fullScreen: command("full-screen", "Toggle Mac full screen"),
  devTools: command("dev-tools", "Toggle developer tools", "Mod+Alt+KeyI"),
  help: command("help", "Filemark help", "Mod+Slash"),
  guides: command("guides", "Guides"),
  shortcuts: command("help-shortcuts", "Keyboard shortcuts"),
  website: command("website", "Open the Filemark website"),
  issue: command("report-issue", "Report an issue"),
} satisfies Record<string, MenuCommand>;

/**
 * Menu items macOS makes from Electron's roles (main/menu.ts, the Edit menu in
 * main/screen.ts), with the keys macOS gives them. They run no command of
 * ours, so the window's list of commands does not have them.
 */
export const ROLE_MENU_ITEMS: MenuCommand[] = [
  command("hide", "Hide Filemark", "Mod+KeyH"),
  command("hide-others", "Hide others", "Mod+Alt+KeyH"),
  command("quit", "Quit Filemark", "Mod+KeyQ"),
  command("undo", "Undo", "Mod+KeyZ"),
  command("redo", "Redo", "Mod+Shift+KeyZ"),
  command("cut", "Cut", "Mod+KeyX"),
  command("copy", "Copy", "Mod+KeyC"),
  command("paste", "Paste", "Mod+KeyV"),
  command("paste-and-match-style", "Paste and match style", "Mod+Alt+Shift+KeyV"),
  command("select-all", "Select all", "Mod+KeyA"),
  command("minimize", "Minimize", "Mod+KeyM"),
];

/** "Shift+Mod+KeyW" and "Mod+Shift+KeyW" are the same key. */
const sameKey = (code: string): string => code.split("+").sort().join("+");

/** The menu item a key already belongs to, for warning about a picked key that equals it. */
export function menuItemOnKey(code: string): MenuCommand | undefined {
  const key = sameKey(code);
  return [...Object.values(MENU_COMMANDS), ...ROLE_MENU_ITEMS].find((c) => c.codes.some((own) => sameKey(own) === key));
}

/**
 * What happens when a picked key equals a menu key: the window gets the key
 * first, runs the picked shortcut and stops the key, so the menu item does not
 * run; when the shortcut can't run there, the key goes on to the menu.
 */
export const menuClashText = (title: string): string =>
  `Same key as the menu item "${title.replace("…", "")}". The window runs this shortcut instead, when it can; otherwise the menu item runs.`;

/** Things only the main process can do to a window. */
export type WindowAction = "close" | "reload" | "zoom-in" | "zoom-out" | "zoom-reset" | "full-screen" | "dev-tools";

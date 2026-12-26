import { app, dialog, shell } from "electron";
import { delimiter } from "node:path";
import { HEADLESS_ENV, TEST_PICK_ENV } from "../shared/paths";
import { UserError } from "./errors";
import { log } from "./log";

/**
 * Everything that can put something on the user's screen besides our own
 * windows. In headless mode (tests) each of these only writes to the log.
 */
export const headless = process.env[HEADLESS_ENV] === "1";

/** Before the app is ready, so it never gets a Dock icon. */
export function hideAppIfHeadless(): void {
  if (!headless) return;
  app.setActivationPolicy("accessory");
  app.dock?.hide();
}

export function showError(title: string, message: string): void {
  if (headless) log("error", `[headless] ${title}: ${message}`);
  else dialog.showErrorBox(title, message);
}

export async function openOutside(url: string): Promise<void> {
  if (headless) log("info", `[headless] would open ${url}`);
  else await shell.openExternal(url);
}

export function showInFinder(path: string): void {
  if (headless) log("info", `[headless] would show in Finder ${path}`);
  else shell.showItemInFolder(path);
}

export async function openWithDefaultApp(path: string): Promise<void> {
  if (headless) {
    log("info", `[headless] would open with its default app ${path}`);
    return;
  }
  const problem = await shell.openPath(path);
  if (problem) throw new UserError("internal", problem);
}

export function setFullScreen(browser: Electron.BrowserWindow): void {
  if (headless) log("info", "[headless] would toggle full screen");
  else browser.setFullScreen(!browser.isFullScreen());
}

export function toggleDevTools(contents: Electron.WebContents): void {
  if (headless) log("info", "[headless] would toggle the developer tools");
  else contents.toggleDevTools();
}

export async function chooseFolders(options: Electron.OpenDialogOptions, parent?: Electron.BaseWindow): Promise<string[]> {
  if (headless) return (process.env[TEST_PICK_ENV] ?? "").split(delimiter).filter(Boolean);
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

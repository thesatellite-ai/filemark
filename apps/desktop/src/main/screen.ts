import { app, clipboard, ClipboardItem, dialog, ipcMain, nativeImage, shell, ShareMenu, systemPreferences, webContents, type MenuItemConstructorOptions } from "electron";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { cp, mkdir, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { promisify } from "node:util";
import { HEADLESS_ENV, OUTSIDE_FILE, type OutsideAction, stateHome, TEST_ANSWER_ENV, TEST_PICK_ENV, TEST_TRASH } from "../shared/paths";
import { PAGE_DIALOGS, pageDialogAnswer } from "../shared/pageDialogs";
import { PAGE_DIALOG_CHANNEL } from "./channels";
import { UserError } from "./errors";
import { log } from "./log";
import { acting, heldBack } from "./ui/acting";

/**
 * Everything that can reach the Mac besides our own windows: the screen, the
 * clipboard, Finder, other apps. In headless mode (tests) none of it happens;
 * each one is written to OUTSIDE_FILE in the test home instead, so tests can
 * check it.
 */
export const headless = process.env[HEADLESS_ENV] === "1";

/** The last few things recorded, named in the log if a window shows up. */
export const recentOutside: string[] = [];
const RECENT_KEPT = 5;

export function record(action: OutsideAction, value: string): void {
  log("info", `[headless] ${action}: ${value}`);
  recentOutside.push(`${action}: ${value}`);
  if (recentOutside.length > RECENT_KEPT) recentOutside.shift();
  try {
    appendFileSync(join(stateHome(process.env, homedir()), OUTSIDE_FILE), `${JSON.stringify({ at: Date.now(), action, value })}\n`);
  } catch (err) {
    log("warn", "could not record an outside action", err);
  }
}

/** Before the app is ready, so it never gets a Dock icon. */
export function hideAppIfHeadless(): void {
  if (!headless) return;
  app.setActivationPolicy("accessory");
  app.dock?.hide();
  // macOS adds these to the Edit and View menus on its own; each can open a
  // panel. Registered defaults live only while the app runs, nothing is saved.
  systemPreferences.registerDefaults({ NSDisabledDictationMenuItem: true, NSDisabledCharacterPaletteMenuItem: true, NSFullScreenMenuItemEverywhere: false });
}

/** In headless mode the preload puts this in place of the page's alert,
 *  confirm, prompt and print before any page code runs: each is recorded and
 *  gets the test's answer (TEST_ANSWER_ENV). The normal app keeps its dialogs. */
export function answerPageDialogs(): void {
  if (!headless) return;
  ipcMain.on(PAGE_DIALOG_CHANNEL, (event, kind: unknown, text: unknown) => {
    const dialogKind = PAGE_DIALOGS.find((d) => d === kind);
    if (dialogKind) record(dialogKind, String(text));
    event.returnValue = dialogKind ? pageDialogAnswer(dialogKind, process.env[TEST_ANSWER_ENV]) : null;
  });
}

export function showError(title: string, message: string): void {
  if (headless) record("error-box", `${title}: ${message}`);
  else dialog.showErrorBox(title, message);
}

/** A warning that doesn't stop anything; the app goes on while it shows. */
export function showNotice(title: string, message: string): void {
  if (headless) record("notice-box", `${title}: ${message}`);
  else void dialog.showMessageBox({ type: "warning", message: title, detail: message });
}

export async function openOutside(url: string): Promise<void> {
  if (heldBack(`Not opened, since it would bring another app forward: ${url}`)) return;
  if (headless) record("browser", url);
  else await shell.openExternal(url);
}

export function showInFinder(path: string): void {
  if (heldBack(`Not shown in Finder, since that would bring Finder forward. It is at ${path}`)) return;
  if (headless) record("finder", path);
  else shell.showItemInFolder(path);
}

export async function openWithDefaultApp(path: string): Promise<void> {
  if (heldBack(`Not opened in another app, since that would bring it forward: ${path}`)) return;
  if (headless) return record("editor", path);
  const problem = await shell.openPath(path);
  if (problem) throw new UserError("internal", problem);
}

/** The Mac's Trash. A hidden app moves it into a trash folder in its own home instead. */
export async function moveToTrash(path: string): Promise<string> {
  if (!headless) {
    await shell.trashItem(path);
    return "the Trash";
  }
  const dir = join(stateHome(process.env, homedir()), TEST_TRASH, `${Date.now()}-${randomBytes(3).toString("hex")}`);
  await mkdir(dir, { recursive: true });
  const to = join(dir, basename(path));
  try {
    await rename(path, to);
  } catch (err) {
    // On another disk: copied, then removed, as the Trash would.
    if ((err as NodeJS.ErrnoException).code !== "EXDEV") throw err;
    await cp(path, to, { recursive: true, verbatimSymlinks: true });
    await rm(path, { recursive: true });
  }
  record("trash", path);
  return to;
}

/** The Mac's Terminal, in this folder. */
export async function openTerminal(dir: string): Promise<void> {
  if (heldBack(`Terminal was not opened, since that would bring it forward. The folder is ${dir}`)) return;
  if (headless) return record("terminal", dir);
  await promisify(execFile)("/usr/bin/open", ["-a", "Terminal", dir]);
}

/** In this app, or in the default one when `appPath` is left out. */
export async function openWithApp(path: string, appPath?: string): Promise<void> {
  if (heldBack(`Not opened in ${appPath ? basename(appPath, ".app") : "another app"}, since that would bring it forward: ${path}`)) return;
  if (headless) return record("open-with", JSON.stringify({ path, app: appPath ?? null }));
  if (!appPath) return openWithDefaultApp(path);
  await promisify(execFile)("/usr/bin/open", ["-a", appPath, path]);
}

/** The Mac's share menu, under the mouse in this window. */
export function shareFiles(paths: string[], browser: Electron.BrowserWindow): void {
  if (heldBack("The Mac's share menu was not opened: it can't be used from the command line.")) return;
  if (headless) return record("share", JSON.stringify(paths));
  new ShareMenu({ filePaths: paths }).popup({ window: browser });
}

export function setFullScreen(browser: Electron.BrowserWindow): void {
  if (heldBack("Full screen takes over the Mac's screen, so it was not done.")) return;
  if (headless) record("full-screen", "toggle");
  else browser.setFullScreen(!browser.isFullScreen());
}

export function toggleDevTools(contents: Electron.WebContents): void {
  if (heldBack("Developer tools were not opened. Open them with: filemark window devtools")) return;
  if (headless) record("dev-tools", "toggle");
  else contents.toggleDevTools();
}

export async function chooseFolders(options: Electron.OpenDialogOptions, parent?: Electron.BaseWindow): Promise<string[]> {
  if (heldBack("The Mac's folder picker was not opened: it can't be used from the command line. Use: filemark folder add FOLDER, or filemark project add FOLDER --background")) return [];
  if (headless) return (process.env[TEST_PICK_ENV] ?? "").split(delimiter).filter(Boolean);
  const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

/** Where to save one file; null when cancelled. */
export async function chooseSaveFile(options: Electron.SaveDialogOptions, parent: Electron.BaseWindow): Promise<string | null> {
  if (headless) return (process.env[TEST_PICK_ENV] ?? "").split(delimiter).find(Boolean) ?? null;
  const result = await dialog.showSaveDialog(parent, options);
  return result.canceled ? null : result.filePath;
}

export async function copyImage(png: Uint8Array): Promise<void> {
  const image = nativeImage.createFromBuffer(Buffer.from(png));
  if (image.isEmpty()) throw new UserError("invalid", "This is not a picture.");
  const { width, height } = image.getSize();
  if (headless) record("clipboard-image", `${width}x${height}`);
  else await clipboard.write([new ClipboardItem({ "image/png": new Blob([new Uint8Array(png)], { type: "image/png" }) })]);
}

/** For an app started without windows: it stays out of the Dock until it shows one. */
export function showInDock(on: boolean): void {
  if (headless) return;
  if (on) void app.dock?.show();
  else app.dock?.hide();
}

export function copyText(text: string): void {
  // The clipboard belongs to the person at the Mac: the text goes into the answer.
  const act = acting();
  if (act) return void act.copied.push(text);
  if (headless) record("clipboard", text);
  else clipboard.writeText(text);
}

/** The page's own clipboard (copy buttons in documents and viewers) goes
 *  through copyText too. Its write permission is refused as well, in case a
 *  copy happens before this runs. */
const PAGE_CLIPBOARD = `(() => {
  const copy = async (text) => { await window.filemarkDesktop.copyText(String(text)); };
  const clipboard = { writeText: copy, write: () => copy("(not text)"), readText: async () => "", read: async () => [] };
  Object.defineProperty(Navigator.prototype, "clipboard", { get: () => clipboard, configurable: true });
})()`;

/** The selected text of the focused page, in a text box too. */
const SELECTED_TEXT = `(() => {
  const el = document.activeElement;
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.selectionStart !== null) return el.value.slice(el.selectionStart, el.selectionEnd ?? el.selectionStart);
  return String(getSelection() ?? "");
})()`;

/** Copy or cut through the Edit menu (and its keys): the selection goes
 *  through copyText, and paste reads nothing from the Mac. */
async function copySelection(cut: boolean): Promise<void> {
  const contents = webContents.getFocusedWebContents();
  if (!contents) return;
  copyText(String(await contents.executeJavaScript(SELECTED_TEXT)));
  if (cut) contents.delete();
}

/** The Edit menu. In headless mode its copy, cut and paste never reach the
 *  Mac's clipboard. */
export function editMenu(): MenuItemConstructorOptions {
  if (!headless) return { role: "editMenu" };
  const fail = (err: unknown) => log("warn", "could not copy the selection", err);
  return {
    label: "Edit",
    submenu: [
      { role: "undo" },
      { role: "redo" },
      { type: "separator" },
      { label: "Cut", accelerator: "CmdOrCtrl+X", click: () => void copySelection(true).catch(fail) },
      { label: "Copy", accelerator: "CmdOrCtrl+C", click: () => void copySelection(false).catch(fail) },
      { label: "Paste", accelerator: "CmdOrCtrl+V", click: () => record("paste", "nothing read from the clipboard") },
      { role: "selectAll" },
    ],
  };
}

type Role = NonNullable<MenuItemConstructorOptions["role"]>;

/**
 * A menu item macOS carries out itself: the About panel, Services, full
 * screen, showing or hiding apps. A hidden app records it instead, with the
 * same key, so nothing reaches the screen or other apps. The normal app keeps
 * the real item.
 */
export function systemItem(role: Role, label: string, accelerator?: string): MenuItemConstructorOptions {
  if (!headless) return { role };
  return { label, ...(accelerator && { accelerator }), click: () => record("menu", role) };
}

/** The Window menu; a hidden app's has only recording items and no window list. */
export function windowMenu(): MenuItemConstructorOptions {
  if (!headless) return { role: "windowMenu" };
  return {
    label: "Window",
    submenu: [systemItem("minimize", "Minimize", "Cmd+M"), systemItem("zoom", "Zoom"), { type: "separator" }, systemItem("front", "Bring All to Front")],
  };
}

/** A right click asks for a menu. The app shows none of its own; a hidden one
 *  records what was under the mouse, so a test can check it. */
export function recordContextMenus(contents: Electron.WebContents): void {
  if (!headless) return;
  contents.on("context-menu", (_event, p) => {
    record("context-menu", JSON.stringify({ x: p.x, y: p.y, link: p.linkURL, selection: p.selectionText.slice(0, 80), editable: p.isEditable }));
  });
}

export function guardPageClipboard(contents: Electron.WebContents): void {
  if (!headless) return;
  contents.on("dom-ready", () => void contents.executeJavaScript(PAGE_CLIPBOARD).catch((err) => log("warn", "could not guard the page clipboard", err)));
}

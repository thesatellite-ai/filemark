import { app, ipcMain } from "electron";
import { basename } from "node:path";
import type { CliResponse, DesktopBridge, FileAddress, FolderSnapshot, Project, ProjectSession } from "../shared/contract";
import { allCommands } from "../cli/commands";
import { commandData } from "../cli/help";
import { ANSWER_CHANNEL, CALL_PREFIX, LISTENING_CHANNEL } from "./channels";
import { addProject, type Commands, dropOn, isFolder, openPath, projectWith, removeFolder, removeProject, renameProject } from "./commands";
import { UserError } from "./errors";
import { isRenderable } from "./fileRules";
import { readProjectFile, resolveInFolder } from "./files";
import { isWebUrl } from "./navigation";
import { APP_URL } from "./rendererProtocol";
import { fromPage } from "./ui/acting";
import { imagesReady, readPicture, saveImages, writeImages } from "./images";
import { chooseFolders, copyImage, copyText, openOutside, openWithDefaultApp, showInFinder, showNotice } from "./screen";
import { githubCall, pictureOfCopy } from "./github/calls";
import { linkCall } from "./links";
import { editCall } from "./edit/calls";
import { reviewCall, type ReviewWatch } from "./review";
import { searchCall } from "./commands/find";
import { STORED_KEYS, type Stored } from "./settings";
import { settingsPath, settingsSchema } from "./settingsFile";
import { isSettingsFile } from "../shared/settingsAddress";
import type { AppState } from "./state";
import { emptySession, knownSplit, recordShown } from "./tabGroups";
import { appearanceChanged } from "./zoom";
import { systemDigitKeys } from "./systemKeys";
import { isAppTab } from "../shared/pages";
import { APPEARANCE_KEY } from "../shared/appearance";
import { READ_KEY } from "../shared/shelfKeys";
import { changed as readChanged } from "./review/events";
import type { AppWindow, Drawing, WindowManager } from "./windows";

const PICK_FOLDERS: Electron.OpenDialogOptions["properties"] = ["openDirectory", "multiSelections"];
const OPEN_AS_PROJECT = "Open as project";

/** What a window that only draws a file may ask for. It saves nothing but the
 *  images, so the user's tabs, settings and unsaved text are never touched. */
const DRAWING_CALLS = new Set<string>(["boot", "readFile", "listProjects", "storageGet", "commandHelp", "settingsFile", "saveImages", "readPicture"] satisfies (keyof DesktopBridge)[]);

/** The answer to a call that is not carried out for such a window; null when it is. */
function whileDrawing(name: string, args: unknown[]): { value: unknown } | null {
  if (DRAWING_CALLS.has(name)) return null;
  const cmd = (args[0] as { cmd?: string } | undefined)?.cmd;
  if (name === "links" && cmd === "check") return null;
  // Lists of unsaved text and of the files in the sidebar: it has none.
  return { value: name === "edit" && (cmd === "unsaved-list" || cmd === "listing") ? [] : null };
}

/** The window shows this one file, whatever the project's own window shows. */
function drawingBoot({ project, file, entry }: Drawing): { project: Project; folders: FolderSnapshot[]; session: ProjectSession } {
  const session = emptySession();
  return {
    project,
    folders: project.folders.map((folder) => ({ folder, missing: false, files: folder.id === file.folderId ? [entry] : [] })),
    session: { ...session, tabs: [file], active: file },
  };
}

type Calls = Omit<DesktopBridge, "pathForDrop" | "onEvent" | "answerRequest">;
type Handlers = { [K in keyof Calls]: (win: AppWindow, ...args: Parameters<Calls[K]>) => ReturnType<Calls[K]> };

export function registerIpc(state: AppState, windows: WindowManager, commands: Commands, review: ReviewWatch): void {
  const projectOf = (win: AppWindow): Project => {
    if (win.drawing) return win.drawing.project;
    const project = win.projectId ? state.project(win.projectId) : undefined;
    if (!project) throw new UserError("invalid", "This window has no project.");
    return project;
  };
  const byId = (id: string): Project => {
    const project = state.project(id);
    if (!project) throw new UserError("not_found", "This project no longer exists.");
    return project;
  };
  /** A window can only name files in its own project. */
  const pathOf = (win: AppWindow, file: FileAddress): string => {
    const picture = pictureOfCopy(commands, projectOf(win), file);
    if (picture) return picture;
    const folder = projectOf(win).folders.find((f) => f.id === file?.folderId);
    const path = folder && typeof file.relPath === "string" ? resolveInFolder(folder, file.relPath) : null;
    if (!path) throw new UserError("invalid", "This file is not in the project.");
    return path;
  };
  const shelfOf = (win: AppWindow, scope: string, key: string) => {
    if (typeof key !== "string") throw new UserError("invalid", "A storage key must be text.");
    if (scope === "global") return state.shelf(null);
    if (scope === "project") return state.shelf(projectOf(win).id);
    throw new UserError("invalid", `Unknown storage scope "${scope}".`);
  };
  const store = (win: AppWindow, scope: string, key: string, change: (values: Record<string, unknown>) => void): void => {
    if (scope === "project" && win.projectRemoved) return;
    const shelf = shelfOf(win, scope, key);
    change(shelf.value);
    shelf.save();
    // A project's own text size changes the zoom of its window.
    if (scope === "project" && key === APPEARANCE_KEY) appearanceChanged(state, win);
    // A file that was read no longer needs the user.
    if (scope === "project" && key === READ_KEY && win.projectId) readChanged(win.projectId);
    if (scope === "global") windows.broadcast({ type: "settings-changed", key }, win);
  };

  /** The theme and the settings live in settings.jsonc, not in the shelf. */
  const settingsPart = (scope: string, key: string): keyof Stored | null =>
    scope === "global" ? ((Object.keys(STORED_KEYS) as (keyof Stored)[]).find((part) => STORED_KEYS[part] === key) ?? null) : null;
  /** The window that saved: it has the values already. */
  let settingsWriter: AppWindow | undefined;
  /** Settles once the file holds the change; fails when it could not be written, so the window says so. */
  const writeSettings = (win: AppWindow, part: keyof Stored, value: unknown): Promise<void> => {
    settingsWriter = win;
    try {
      return state.settings.writePart(part, value);
    } finally {
      settingsWriter = undefined;
    }
  };
  state.onSettingsChanged = (parts) => {
    for (const part of parts) windows.broadcast({ type: "settings-changed", key: STORED_KEYS[part] }, settingsWriter);
    windows.broadcast({ type: "settings-file", check: state.settings.status() });
  };

  /** Folders and files from a drop or the picker: into this window's project;
   *  on the start window a folder is a project and a file opens where it is. */
  const take = async (win: AppWindow, paths: string[]): Promise<void> => {
    if (win.projectId) return dropOn(commands, projectOf(win), paths);
    const folders = paths.filter(isFolder);
    for (const path of [...folders, ...paths.filter((p) => !folders.includes(p))]) await openPath(commands, path, true);
  };

  const handlers: Handlers = {
    async boot(win) {
      win.page.started();
      if (win.drawing) return { ...drawingBoot(win.drawing), version: app.getVersion(), systemKeys: [] };
      const project = win.projectId ? projectOf(win) : null;
      const folders = project ? await win.snapshots(project) : [];
      const session: ProjectSession = project
        ? state.session(project.id).value
        : emptySession();
      if (project) review.opened(project);
      return { project, folders, session, version: app.getVersion(), systemKeys: await systemDigitKeys() };
    },
    readFile: async (win, file) => readProjectFile(isSettingsFile(file) ? settingsPath(state.home) : pathOf(win, file)),
    dropPaths: (win, paths) => take(win, paths),
    async pickFolder(win) {
      const buttonLabel = win.projectId ? "Add to project" : OPEN_AS_PROJECT;
      await take(win, await chooseFolders({ properties: PICK_FOLDERS, buttonLabel }, win.browser));
    },
    listProjects: async () => state.projects.map((p) => ({ ...p, open: windows.isOpen(p.id) })),
    chooseFolders: (win) => chooseFolders({ properties: PICK_FOLDERS, buttonLabel: "Choose" }, win.browser),
    async checkFolders(_win, paths) {
      const folders = paths.filter(isFolder);
      return { folders: folders.map((path) => ({ path, name: basename(path) || path })), existing: projectWith(commands, folders) ?? null };
    },
    async createProject(_win, paths, name, links = []) {
      const repos = links.map((link) => commands.github.link(link));
      const { project } = addProject(commands, paths, name ?? (paths.length === 0 && repos[0] ? state.freeName(repos[0].repo) : undefined));
      windows.openProject(project, { raise: true });
      for (const link of links) commands.github.start(project, link);
    },
    async openFolderAsProject(win) {
      const paths = await chooseFolders({ properties: PICK_FOLDERS, buttonLabel: OPEN_AS_PROJECT }, win.browser);
      for (const path of paths) await openPath(commands, path, true);
    },
    async openStartWindow() {
      windows.openStart({ raise: true });
    },
    async openProject(_win, id) {
      windows.openProject(byId(id), { raise: true });
    },
    renameProject: (_win, id, name) => renameProject(commands, byId(id), String(name)),
    async removeProject(win, id) {
      const kept = await removeProject(commands, byId(id));
      if (!kept || win.projectId !== id) return kept;
      // Its own window is closing and can't say it.
      showNotice("Filemark", kept);
      return null;
    },
    github: (win, call) => githubCall(commands, win.projectId ? projectOf(win) : null, call),
    removeFolder: (_win, id, folderId) => removeFolder(commands, byId(id), folderId),
    async windowAction(win, action) {
      // After the answer, because the page may be gone by then.
      setImmediate(() => win.act(action));
    },
    async rescanFolders(win) {
      const changed = await Promise.all([...win.watchers.values()].map((w) => w.rescanNow()));
      return changed.reduce((sum, n) => sum + n, 0);
    },
    dataFolder: async () => state.home,
    async showDataFolder() {
      showInFinder(state.home);
    },
    async saveSession(win, session) {
      if (win.projectRemoved) return;
      const project = projectOf(win);
      const file = state.session(project.id);
      // A page tab (Settings) is kept like a file.
      const known = (a: FileAddress): boolean => isAppTab(a) || project.folders.some((f) => f.id === a.folderId);
      const shown = {
        tabs: session.tabs.filter(known),
        active: session.active && known(session.active) ? session.active : null,
        pinned: Array.isArray(session.pinned) ? session.pinned.filter(known) : [],
        preview: session.preview && known(session.preview) ? session.preview : null,
        scroll: session.scroll,
        split: knownSplit(session.split, known),
      };
      if (!recordShown(file.value, String(session.group), shown)) return;
      file.save();
      windows.updateTitle(project);
    },
    links: (win, call) => linkCall(commands, projectOf(win), call),
    edit: (win, call) => editCall(commands, projectOf(win), call),
    // "Needs you" is about every project, so the window without one can ask too.
    review: (win, call) => reviewCall(commands, String(call?.cmd).startsWith("needs") ? null : projectOf(win), call),
    search: (win, call) => searchCall(commands, win, projectOf(win), call),
    async groups(win, request) {
      if (!/^(group|tab)\./.test(String(request?.cmd))) throw new UserError("invalid", "Not a group or tab change.");
      // Always this window's project, whatever the page asked for.
      return commands.run({ ...request, project: projectOf(win).id });
    },
    commandHelp: async () => allCommands.map(commandData),
    settingsFile: async () => ({ path: state.settings.path, schema: settingsSchema(), check: state.settings.status() }),
    storageGet: async (win, scope, key) => {
      const part = settingsPart(scope, key);
      return part ? state.settings.stored[part] : (shelfOf(win, scope, key).value[key] ?? null);
    },
    async storageSet(win, scope, key, value) {
      const part = settingsPart(scope, key);
      if (part) return writeSettings(win, part, value);
      store(win, scope, key, (values) => (values[key] = value));
    },
    async storageDelete(win, scope, key) {
      const part = settingsPart(scope, key);
      if (part) return writeSettings(win, part, null);
      store(win, scope, key, (values) => delete values[key]);
    },
    async copyPath(win, file) {
      copyText(pathOf(win, file));
    },
    async copyText(_win, text) {
      copyText(text);
    },
    imagesReady: async (_win, to) => imagesReady(to),
    async saveImages(win, files) {
      if (!win.drawing) return saveImages(state, win, files);
      const { dir, replace } = win.drawing;
      return { paths: await writeImages(dir, files, replace), where: dir };
    },
    copyImage: (_win, png) => copyImage(png),
    readPicture: (_win, url) => readPicture(url),
    async revealInFinder(win, file) {
      showInFinder(pathOf(win, file));
    },
    async openInEditor(win, file) {
      const path = pathOf(win, file);
      // The system opens a file by running its default app, so only documents.
      if (!isRenderable(path)) throw new UserError("not_supported", "This kind of file can't be opened from here.");
      await openWithDefaultApp(path);
    },
    async openExternal(_win, url) {
      if (!isWebUrl(url)) throw new UserError("invalid", "Only web and mail links can be opened.");
      await openOutside(url);
    },
  };

  const senderWindow = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): AppWindow => {
    const win = windows.forContents(event.sender);
    const fromPage = event.senderFrame !== null && event.senderFrame === event.sender.mainFrame;
    if (!win || !fromPage || !event.senderFrame.url.startsWith(APP_URL)) throw new Error("Call from an unknown page.");
    return win;
  };

  for (const [name, handler] of Object.entries(handlers) as [string, (win: AppWindow, ...args: unknown[]) => Promise<unknown>][]) {
    ipcMain.handle(CALL_PREFIX + name, async (event, ...args: unknown[]) => {
      const win = senderWindow(event);
      const answer = win.drawing && whileDrawing(name, args);
      const result = answer ? answer.value : await fromPage(event.sender, () => handler(win, ...args));
      // After this answer is on its way, so events never arrive before it.
      if (name === "boot") setImmediate(() => win.markBooted());
      return result;
    });
  }
  ipcMain.on(LISTENING_CHANNEL, (event) => senderWindow(event).markListening());
  ipcMain.on(ANSWER_CHANNEL, (event, id: unknown, response: CliResponse) => senderWindow(event).requests.answer(id, response));
}

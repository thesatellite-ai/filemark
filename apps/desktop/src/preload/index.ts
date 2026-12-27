import { contextBridge, ipcRenderer, webUtils } from "electron";
import { ANSWER_CHANNEL, CALL_PREFIX, EVENT_CHANNEL, HEADLESS_ARG, LISTENING_CHANNEL, PAGE_DIALOG_CHANNEL } from "../main/channels";
import { blockPagePickers, type PageDialogAsk, replacePageDialogs } from "../shared/pageDialogs";
import type { DesktopBridge, WindowEvent } from "../shared/contract";

/** Electron wraps errors as "Error invoking remote method '…': Error: text".
 *  Pages show these to the user, so keep only the text. */
async function call(name: string, ...args: unknown[]): Promise<never> {
  try {
    return (await ipcRenderer.invoke(CALL_PREFIX + name, ...args)) as never;
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    throw new Error(text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ""));
  }
}

const bridge: DesktopBridge = {
  boot: () => call("boot"),
  readFile: (file) => call("readFile", file),
  pathForDrop: (file) => webUtils.getPathForFile(file),
  dropPaths: (paths) => call("dropPaths", paths),
  pickFolder: () => call("pickFolder"),
  listProjects: () => call("listProjects"),
  chooseFolders: () => call("chooseFolders"),
  checkFolders: (paths) => call("checkFolders", paths),
  createProject: (paths, name, links) => call("createProject", paths, name, links),
  openFolderAsProject: () => call("openFolderAsProject"),
  openStartWindow: () => call("openStartWindow"),
  openProject: (id) => call("openProject", id),
  renameProject: (id, name) => call("renameProject", id, name),
  removeProject: (id) => call("removeProject", id),
  removeFolder: (id, folderId) => call("removeFolder", id, folderId),
  github: (githubCall) => call("github", githubCall),
  windowAction: (action) => call("windowAction", action),
  rescanFolders: () => call("rescanFolders"),
  dataFolder: () => call("dataFolder"),
  showDataFolder: () => call("showDataFolder"),
  saveSession: (session) => call("saveSession", session),
  groups: (request) => call("groups", request),
  links: (linkCall) => call("links", linkCall),
  edit: (editCall) => call("edit", editCall),
  review: (reviewCall) => call("review", reviewCall),
  search: (searchCall) => call("search", searchCall),
  storageGet: (scope, key) => call("storageGet", scope, key),
  storageSet: (scope, key, value) => call("storageSet", scope, key, value),
  storageDelete: (scope, key) => call("storageDelete", scope, key),
  copyPath: (file) => call("copyPath", file),
  copyText: (text) => call("copyText", text),
  imagesReady: (to) => call("imagesReady", to),
  saveImages: (files, about) => call("saveImages", files, about),
  copyImage: (png) => call("copyImage", png),
  readPicture: (url) => call("readPicture", url),
  revealInFinder: (file) => call("revealInFinder", file),
  openInEditor: (file) => call("openInEditor", file),
  openExternal: (url) => call("openExternal", url),
  commandHelp: () => call("commandHelp"),
  settingsFile: () => call("settingsFile"),
  onEvent(listener) {
    const handler = (_event: unknown, payload: WindowEvent): void => listener(payload);
    ipcRenderer.on(EVENT_CHANNEL, handler);
    ipcRenderer.send(LISTENING_CHANNEL);
    return () => ipcRenderer.off(EVENT_CHANNEL, handler);
  },
  answerRequest: (id, response) => ipcRenderer.send(ANSWER_CHANNEL, id, response),
};

contextBridge.exposeInMainWorld("filemarkDesktop", bridge);

// A hidden app (tests) never opens a native dialog or picker: the page's alert,
// confirm, prompt and print ask the main process instead, and its pickers stay
// shut. This runs before any page code.
if (process.argv.includes(HEADLESS_ARG)) {
  const ask: PageDialogAsk = (kind, text) => ipcRenderer.sendSync(PAGE_DIALOG_CHANNEL, kind, text) as string | null;
  contextBridge.executeInMainWorld({ func: replacePageDialogs, args: [ask] });
  contextBridge.executeInMainWorld({ func: blockPagePickers, args: [ask] });
}

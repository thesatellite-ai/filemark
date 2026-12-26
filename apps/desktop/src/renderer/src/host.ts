import type { ThemeSettings } from "@filemark/core";
import { getHost, type Host, type ValueStore } from "@/app/host";
import type { RevisionStorageAdapter } from "@/app/revision";
import type { Settings } from "@/app/settings";
import type { StorageScope } from "../../shared/contract";
import { attempt, bridge } from "./bridge";
import { EmptyProject } from "./EmptyProject";
import { addressOf, projectStorage, savedScroll } from "./library";
import { addToDraft } from "./projectDraft";
import { PaletteButton, ProjectSwitcher } from "./ProjectSwitcher";
import { useWindow } from "./windowState";

const settingListeners = new Map<string, () => void>();

/** Another window changed a shared setting. */
export function settingChanged(key: string): void {
  settingListeners.get(key)?.();
}

function globalValue<T>(key: string): ValueStore<T> {
  const get = async (): Promise<T | null> => (await bridge.storageGet("global", key)) as T | null;
  return {
    get,
    set: (value) => bridge.storageSet("global", key, value),
    subscribe(listener) {
      settingListeners.set(key, () => void get().then(listener));
    },
  };
}

function keyValue(scope: StorageScope): RevisionStorageAdapter {
  return {
    get: async (key) => (await bridge.storageGet(scope, key)) ?? undefined,
    set: (key, value) => bridge.storageSet(scope, key, value),
    remove: (key) => bridge.storageDelete(scope, key),
  };
}

export function openExternal(url: string): void {
  void attempt(bridge.openExternal(url));
}

export function dropFiles(files: File[]): void {
  const paths = files.map((file) => bridge.pathForDrop(file)).filter(Boolean);
  if (paths.length === 0) useWindow.getState().notify("Only files and folders from this Mac can be dropped here.");
  else if (useWindow.getState().overlay?.kind === "new-project") void addToDraft(paths);
  else void attempt(bridge.dropPaths(paths));
}

export function createHost(version: string, inProject: boolean): Host {
  const projectValues = keyValue("project");
  // macOS draws the window buttons over the page when there is no title bar.
  const insetTitleBar = window.outerHeight === window.innerHeight;
  return {
    caps: {
      ...getHost().caps,
      realPaths: true,
      liveReload: true,
      managedLibrary: true,
      urlSync: false,
      webRecents: false,
      setup: false,
      titleBar: true,
    },
    version: () => version,
    storage: projectStorage,
    theme: globalValue<ThemeSettings>("theme"),
    settings: globalValue<Settings>("settings"),
    revisions: projectValues,
    guard: () => projectValues,
    openExternal,
    openSettings: () => useWindow.getState().show({ kind: "settings" }),
    openHelp: () => useWindow.getState().show({ kind: "help" }),
    ownsShortcuts: true,
    canPickFolder: () => true,
    async pickFolder() {
      await attempt(bridge.pickFolder());
      return null; // the main process adds it and reports back
    },
    onDrop: dropFiles,
    removeFolder(folderId) {
      const { project } = useWindow.getState();
      if (project) void attempt(bridge.removeFolder(project.id, folderId));
    },
    fileActions: {
      // Rejects on failure, so the menu doesn't say "Copied".
      copyPath: (file) => bridge.copyPath(addressOf(file)),
      reveal: async (file) => void (await attempt(bridge.revealInFinder(addressOf(file)))),
      openInEditor: async (file) => void (await attempt(bridge.openInEditor(addressOf(file)))),
    },
    scroll: savedScroll,
    text: {
      openFolder: inProject ? "Add folder" : "Open folder",
      get drop() {
        if (useWindow.getState().overlay?.kind === "new-project") return "Drop to add to the new project";
        return inProject ? "Drop to add to this project" : "Drop to open as a project";
      },
      library: "project",
      formats: "Which kinds of files show up in your projects. The files themselves are not touched.",
      noTasks: "No tasks in this project yet. Any markdown line like “- [ ] Write the notes” is one.",
      settingsSubtitle: "Settings · shared by all windows",
      shortcuts: {
        nextTab: "Activate the next tab.",
        closeTab: "Close the active tab. ⌘W does the same.",
        jumpToTab: "Activate the tab at that position.",
      },
    },
    topBarClassName: `[-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag] ${insetTitleBar ? "pl-20" : ""}`,
    TopBarStart: ProjectSwitcher,
    TopBarActions: PaletteButton,
    EmptyView: EmptyProject,
  };
}

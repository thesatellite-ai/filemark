import type { ThemeSettings } from "@filemark/core";
import { getHost, type Host, type ValueStore } from "@/app/host";
import type { RevisionStorageAdapter } from "@/app/revision";
import type { StorageScope } from "../../shared/contract";
import { fixedKeysOn, fixedKeyText } from "../../shared/features/keys";
import { DESKTOP_SHORTCUT_TEXT, rowOfKey } from "../../shared/shortcutText";
import { ALL_SHORTCUTS, isShortcutEnabled, useSettings, type Settings, type ShortcutId } from "@/app/settings";
import { GROUP_ROWS, groupRowNote } from "./groupKeys";
import { attempt, bridge } from "./bridge";
import { EmptyProject } from "./EmptyProject";
import { groupTabBar } from "./GroupBar";
import { AddFromGithubButton } from "./github/AddButton";
import { GithubNote } from "./github/GithubNote";
import { GithubSettingsSection } from "./github/GithubSettings";
import { takeLink } from "./github/links";
import { githubFolder } from "./github/state";
import { openFile } from "./tabActions";
import { markRead, useUnread } from "./unread";
import { buttonTitle } from "./helpTips";
import { addressOf, projectStorage, savedScroll } from "./library";
import { StartWithHistory } from "./history";
import { assetsFor, fileLinks } from "./links";
import { projectTheme } from "./appearance";
import { addToDraft } from "./projectDraft";
import { PaletteButton, ProjectSwitcher } from "./ProjectSwitcher";
import { useWindow } from "./windowState";
import { FindBar } from "./find/FindBar";
import { Breadcrumbs } from "./breadcrumbs/Breadcrumbs";
import { SearchPanel } from "./find/SearchPanel";
import { closePanel, openFolderSearch } from "./find/panel";
import { SettingsFileButton } from "./settingsFile";
import { toggleSidebar } from "./sidebar";
import { splitParts } from "./split";
import { editorParts } from "./editor";
import { EditButton } from "./editor/EditButton";
import { createElement, Fragment } from "react";
import { pageParts } from "./pages";
import { NeedsButton } from "./review/NeedsPage";
import { ReviewBar } from "./review/ReviewBar";
import { notesStore } from "./review/state";
import { fileTree } from "./tree/fileTree";

/** The desktop's words for each shortcut, with why a row of group keys does
 *  nothing when the Mac keeps its keys. */
function shortcutText(): Partial<Record<ShortcutId, string>> {
  const text = { ...DESKTOP_SHORTCUT_TEXT };
  for (const { shortcut } of GROUP_ROWS) {
    const note = groupRowNote(shortcut);
    if (note) text[shortcut] = note;
  }
  return text;
}

/** A picked key inside a row of keys that is on, such as ⌥⌘3. */
function rowClash(code: string): string | undefined {
  const row = rowOfKey(code);
  if (!row || !isShortcutEnabled(useSettings.getState().settings, row)) return undefined;
  const spec = ALL_SHORTCUTS.find((s) => s.id === row)!;
  return `Same key as "${spec.label}" (${spec.chord}). This shortcut runs instead.`;
}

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
    // A project can keep its own text size and widths.
    theme: inProject ? projectTheme(globalValue<ThemeSettings>("theme")) : globalValue<ThemeSettings>("theme"),
    settings: globalValue<Settings>("settings"),
    revisions: projectValues,
    guard: () => projectValues,
    openExternal,
    openSettings: () => useWindow.getState().show({ kind: "settings" }),
    openHelp: () => useWindow.getState().show({ kind: "help" }),
    ownsShortcuts: true,
    buttonTitle,
    canPickFolder: () => true,
    async pickFolder() {
      await attempt(bridge.pickFolder());
      return null; // the main process adds it and reports back
    },
    onDrop: dropFiles,
    onDropLink: (link) => takeLink(link, true),
    async removeFolder(folderId) {
      const { project, notify } = useWindow.getState();
      const kept = project && (await attempt(bridge.removeFolder(project.id, folderId)));
      if (kept) notify(kept);
    },
    fileActions: {
      // Rejects on failure, so the menu doesn't say "Copied".
      copyPath: (file) => bridge.copyPath(addressOf(file)),
      reveal: async (file) => void (await attempt(bridge.revealInFinder(addressOf(file)))),
      openInEditor: async (file) => void (await attempt(bridge.openInEditor(addressOf(file)))),
    },
    fileLinks,
    backlinksShown: 100,
    assets: assetsFor,
    scroll: savedScroll,
    text: {
      openFolder: inProject ? "Add folder" : "Open folder",
      get drop() {
        if (useWindow.getState().overlay?.kind === "new-project") return "Drop to add to the new project";
        return inProject ? "Drop to add to this project" : "Drop to open as a project";
      },
      dropLink: "Drop to add this link from GitHub",
      folderRemoval: (folderId) =>
        `${githubFolder(folderId) ? "Filemark's copy from GitHub is deleted from this Mac, unless you changed something in it or another project uses it." : "The files on disk are not touched."} Your notes on these files are removed from this project.`,
      library: "project",
      formats: "Which kinds of files show up in your projects. The files themselves are not touched.",
      noTasks: "No tasks in this project yet. Any markdown line like “- [ ] Write the notes” is one.",
      noMatches: "Nothing has that. Try fewer letters, or type @ to search one folder.",
      keyClash: (code: string) => [...fixedKeysOn(code).map(fixedKeyText), rowClash(code)].filter(Boolean).join(" ") || undefined,
      settingsSubtitle: "Settings · shared by all windows",
      shortcuts: shortcutText(),
    },
    // A narrow window hides the title bar buttons marked to fold; each one
    // is still in the command palette. "Needs you" takes room of its own, so
    // they fold a little earlier while something waits.
    topBarClassName: `[-webkit-app-region:drag] [&_button]:[-webkit-app-region:no-drag] max-[900px]:[&_[data-fold=wide]]:hidden max-[700px]:[&_[data-fold=narrow]]:hidden max-[980px]:has-[[data-needs-button]]:[&_[data-fold=wide]]:hidden max-[780px]:has-[[data-needs-button]]:[&_[data-fold=narrow]]:hidden max-[700px]:has-[[data-needs-button]]:[&_[data-fold=tight]]:hidden ${insetTitleBar ? "pl-20" : ""}`,
    TopBarStart: inProject ? StartWithHistory : ProjectSwitcher,
    toggleSidebar,
    TopBarActions: inProject ? ProjectTopBarActions : PaletteButton,
    EmptyView: EmptyProject,
    ViewerOverlay: FindBar,
    SidePanel: SearchPanel,
    sidePanelPart: { name: "The search panel", close: closePanel },
    DocumentBar: DocumentBars,
    SettingsFile: SettingsFileButton,
    github: { Settings: GithubSettingsSection, ...(inProject && { AddButton: AddFromGithubButton }) },
    ...(inProject && { tabBar: groupTabBar, sidebar: projectSidebar, split: splitParts, pages: pageParts, editor: editorParts, notes: notesStore }),
  };
}

/** What needs the user, Edit (⌘E) and the palette button. */
function ProjectTopBarActions() {
  return createElement(Fragment, null, createElement(NeedsButton), createElement(EditButton), createElement(PaletteButton));
}

/** Above the document: where it is, then what an agent asks or changed. */
function DocumentBars(props: { fileId: string | null; box?: HTMLElement | null }) {
  return createElement(Fragment, null, createElement(Breadcrumbs, props), createElement(ReviewBar, { fileId: props.fileId }));
}

/** The tree's keys, preview tabs and unread dots in a project window. */
const projectSidebar: NonNullable<Host["sidebar"]> = {
  open: (id, how) => void openFile(id, how),
  useUnread: () => useUnread((s) => s.ids),
  markAllRead: () => void markRead(null),
  searchFolder: openFolderSearch,
  files: fileTree,
  FolderNote: GithubNote,
};

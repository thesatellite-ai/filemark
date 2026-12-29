import { DEFAULT_THEME, drawTo, isDarkTheme, PIECE_ATTR, SCROLL_CLAIM_EVENT, SECTIONS_ATTR } from "@filemark/core";
import { readFileContent } from "@/app/fs";
import { getHost } from "@/app/host";
import { exportShownImages } from "@/app/imageExport";
import { openInPlayground } from "@/app/playground";
import { SHELL_COMMANDS, type KeyCommand } from "@/app/shellCommands";
import { useShellUi } from "@/app/shellUi";
import { removeFolderAfterAsking, setAllOpen } from "@/app/shell/Sidebar";
import { FONTS, THEME_RANGES, THEMES } from "@/app/themeOptions";
import { activeView, useLibrary, type LibraryFile, type LibraryFolder } from "@/app/store";
import { LINKS } from "@/lib/links";
import { SETTINGS_SECTIONS } from "@/options/OptionsApp";
import { FEATURES } from "../../shared/features";
import { MENU_COMMANDS as MENU, type WindowAction } from "../../shared/menuCommands";
import { MOVED_KEY } from "../../shared/shelfKeys";
import { attempt, bridge } from "./bridge";
import { canReopenTab, reopenTab } from "./closedTabs";
import { FIND_COMMANDS } from "./find/findCommands";
import { TREE_COMMANDS } from "./tree/treeCommands";
import { EDITOR_COMMANDS } from "./editor/commands";
import { BREADCRUMB_COMMANDS } from "./breadcrumbs/commands";
import { GUIDE_NAMES, GUIDE_TITLES } from "../../shared/guideNames";
import { githubFolders, updateFromGithub } from "./github/state";
import { GROUP_COMMANDS } from "./groupCommands";
import { closeAllTabs, closeOtherTabs } from "./tabActions";
import { HISTORY_COMMANDS } from "./history";
import { LINK_PREVIEW_COMMANDS } from "./linkPreview";
import { READING_COMMANDS } from "./reading/commands";
import { NEEDS_COMMANDS, REVIEW_COMMANDS } from "./review/commands";
import { keysOf } from "./keys";
import type { Choice, ListPage, Page } from "./palette";
import { projectsPage, removeProject, renameProjectPage } from "./projects";
import { BROWSER_ONLY } from "./settingsSections";
import { openSettingsFile } from "./settingsFile";
import { setSidebar, sidebarShown, toggleSidebar } from "./sidebar";
import { SPLIT_COMMANDS } from "./split";
import { useWindow } from "./windowState";

export const GROUPS = ["Project", "File", "Tabs", "View", "Notes and revisions", "Appearance", "App"] as const;

/**
 * One thing the user can do. This list is the only place that says what a
 * command is called, which keys run it and when it is available: the palette,
 * the keyboard, the help page and the Mac menu all go through it.
 */
export interface Command extends Omit<KeyCommand, "run"> {
  id: string;
  /** A text, or one that depends on the state ("Star" or "Unstar"). */
  title: string | (() => string);
  group: (typeof GROUPS)[number];
  /** Other words people may look for. */
  keywords?: string[];
  /** Keys that do this in another way; only shown. */
  alsoKeys?: string[];
  /** False = left out of the palette. */
  listed?: false;
  /** Its key also works while a dialog waits for an answer. */
  inDialogs?: true;
  /** Holding the key down repeats it. */
  repeats?: true;
  run?(e?: KeyboardEvent): void | Promise<void>;
  /** Needs a choice first: this list or line opens in the palette. */
  page?(): Page;
}

const lib = useLibrary.getState;
const ui = useShellUi.getState;
const win = useWindow.getState;

const activeFile = (): LibraryFile | undefined => {
  const { activeFileId, files } = lib();
  return activeFileId ? files[activeFileId] : undefined;
};
const hasFile = (): boolean => activeFile() !== undefined;
const isMarkdown = (): boolean => /^(md|mdx|markdown)$/i.test(activeFile()?.ext ?? "");
const isGithub = (): boolean => activeView(lib()) === "github";
const hasNotes = (): boolean => (ui().notes?.notes.length ?? 0) > 0;
const tracked = (): boolean => hasFile() && (ui().revision?.tracked ?? false);
const hasRevisions = (): boolean => tracked() && ui().revision!.revisions.length > 0;

const folders = (): LibraryFolder[] => Object.values(lib().folders);
const hasFolders = (): boolean => folders().length > 0;
const several = (): boolean => folders().length > 1;
const nameOf = (folder: LibraryFolder): string => folder.label || folder.name;

/** A folder with one file has no filter field. */
function filterable(): LibraryFolder[] {
  const files = Object.values(lib().files);
  return folders().filter((folder) => files.filter((f) => f.folderId === folder.id && !f.missing).length > 1);
}

function foldersPage(placeholder: string, pick: (folder: LibraryFolder) => Pick<Choice, "run" | "page">, list = folders): ListPage {
  return {
    placeholder,
    empty: "No folder with that name.",
    load: () => list().map((f) => ({ id: f.id, title: nameOf(f), detail: f.rootPath, ...pick(f) })),
  };
}

const folderNamePage = (folder: LibraryFolder): Page => ({
  prompt: `Name to show for "${folder.name}". Leave it empty to use the folder's own name.`,
  value: nameOf(folder),
  submit: (name) => void lib().setFolderLabel(folder.id, name.trim() === folder.name ? null : name),
});

/** Makes the sidebar visible, whatever hides it. */
function showSidebar(): void {
  if (lib().fullscreen) lib().toggleFullscreen();
  setSidebar(true);
}

function filterFolder(folderId: string): void {
  showSidebar();
  ui().requestFolderFilter(folderId);
}

async function copy(text: string | null | undefined, what: string): Promise<void> {
  if (text == null) return win().notify("This file can't be read right now.");
  try {
    await bridge.copyText(text);
    win().notify(`Copied the ${what}.`);
  } catch {
    win().notify(`Could not copy the ${what}.`);
  }
}

/** Shown on the first ⌘P after switching projects moved to ⌃R. */
let movedUnseen = false;
void attempt(bridge.storageGet("global", MOVED_KEY)).then((seen) => (movedUnseen = !seen));

/** Go to file, and by its first letter: ":120" a line, "name:120" a line of
 *  that file, "@" a heading, ">" a command, as in VS Code. */
function goToFilePage(): ListPage {
  const page = filesPage();
  return {
    ...page,
    note() {
      if (!movedUnseen) return "Type :120 for a line, @ for a heading, > for a command.";
      movedUnseen = false;
      void attempt(bridge.storageSet("global", MOVED_KEY, true));
      const [key] = keysOf(commandById("switch-project")!);
      return `Switch project moved to ${key}. This key now goes to a file.`;
    },
    route(query) {
      if (query.startsWith(">")) return { page: commandsPage, query: query.slice(1) };
      if (query.startsWith("@")) return { page: headingsPage(), query: query.slice(1) };
      const line = /^(.*):(\d+)$/.exec(query);
      if (!line) return undefined;
      const [, name, number] = line;
      return name!.trim() ? { page: filesPage(Number(number)), query: name! } : { page: linePage(Number(number)), query: "" };
    },
  };
}

function linePage(line: number): ListPage {
  const file = activeFile();
  return {
    placeholder: "Go to line…",
    empty: "Open a file first.",
    load: () => (file ? [{ id: `line-${line}`, title: `Go to line ${line}`, detail: file.path, run: () => lib().openLocation(file.id, { line }) }] : []),
  };
}

/** Files that are open or were read lately come first. With a line, picking
 *  one goes to that line. */
function filesPage(line?: number): ListPage {
  return {
    placeholder: "Go to file…",
    // A getter, so the key is the one set now.
    get empty() {
      return `No file with that name. To find text inside files: ${searchKey()}.`;
    },
    load() {
      const { files, folders: all, openTabs, recentIds, activeFileId } = lib();
      const first = new Set([...recentIds, ...openTabs]);
      const rest = Object.values(files).filter((f) => !first.has(f.id) && !f.missing);
      const row = (f: LibraryFile): Choice => {
        const folder = several() && f.folderId ? all[f.folderId] : undefined;
        const detail = folder ? `${nameOf(folder)}/${f.path}` : f.path;
        return {
          id: f.id,
          title: f.name,
          fileIcon: f.name,
          detail: detail === f.name ? undefined : detail,
          mark: f.id === activeFileId ? "shown" : openTabs.includes(f.id) ? "open" : undefined,
          run: () => (line === undefined ? lib().setActive(f.id) : lib().openLocation(f.id, { line })),
        };
      };
      return [...[...first].flatMap((id) => (files[id] ? [files[id]] : [])), ...rest].map(row);
    },
  };
}

// The active side's document (with two sides, "main" is only the left one).
const headings = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>("[data-fv-viewer-scroll] .fv-mdx-body :is(h1, h2, h3, h4)")].filter((h) => h.textContent?.trim() && !h.closest(`[${PIECE_ATTR}]`));

function headingsPage(): ListPage {
  return {
    placeholder: "Go to heading…",
    empty: "No heading with that text.",
    load: () => {
      const jump = (h: HTMLElement): void => {
        // A jump the reader asked for: with the sides scrolling together, the other follows.
        h.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT, { bubbles: true }));
        h.scrollIntoView({ block: "start" });
      };
      // A long document drawn by section has headings not in the page yet;
      // its contents list has them all, and a jump draws the part first.
      const scroller = document.querySelector<HTMLElement>("[data-fv-viewer-scroll]");
      if (scroller?.querySelector(`[${SECTIONS_ATTR}]`)) {
        return [...scroller.querySelectorAll<HTMLAnchorElement>(".fv-toc li > a[href^='#']")].map((a, i) => {
          const id = decodeURIComponent(a.hash.slice(1));
          return {
            id: String(i),
            title: `${"\u2003".repeat(Number(a.parentElement?.dataset.depth ?? 1) - 1)}${a.textContent!.trim()}`,
            run: () => {
              drawTo(scroller, { id });
              const h = scroller.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
              if (h) jump(h);
            },
          };
        });
      }
      return headings().map((h, i) => ({
        id: String(i),
        title: `${"\u2003".repeat(Number(h.tagName[1]) - 1)}${h.textContent!.trim()}`,
        run: () => jump(h),
      }));
    },
  };
}

function tabsPage(): ListPage {
  return {
    placeholder: "Go to tab…",
    empty: "No tab with that name.",
    load() {
      const { openTabs, files, activeFileId, setActive } = lib();
      return openTabs.flatMap((id) => {
        const file = files[id];
        if (!file) return [];
        return [{ id, title: file.name, detail: file.path, mark: id === activeFileId ? "shown" : undefined, run: () => setActive(id) }];
      });
    },
  };
}

function moveTab(step: 1 | -1): void {
  const { openTabs, activeFileId, reorderTabs } = lib();
  const target = openTabs[openTabs.indexOf(activeFileId!) + step];
  if (target) reorderTabs(activeFileId!, target, step === 1 ? "after" : "before");
}
const canMove = (step: 1 | -1) => (): boolean => {
  const { openTabs, activeFileId } = lib();
  return activeFileId !== null && openTabs[openTabs.indexOf(activeFileId) + step] !== undefined;
};

type Theme = ReturnType<typeof lib>["theme"];
type Range = { min: number; max: number; step: number };

const valuesOf = ({ min, max, step }: Range): number[] =>
  Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => Number((min + i * step).toFixed(2)));

/** A list of values with the current one marked. */
function themePage<K extends keyof Theme>(
  placeholder: string,
  key: K,
  values: { value: Theme[K]; title: string; detail?: string }[],
): ListPage {
  return {
    placeholder,
    load: () =>
      values.map(({ value, title, detail }) => {
        const current = lib().theme[key] === value;
        const isDefault = DEFAULT_THEME[key] === value;
        return {
          id: String(value),
          title,
          detail,
          mark: current ? "current" : isDefault ? "default" : undefined,
          preselect: current,
          run: () => lib().setTheme({ [key]: value }),
        };
      }),
  };
}

const px = (value: number) => ({ value, title: `${value} px` });

function widthPage(): ListPage {
  const key = isGithub() ? "githubWidth" : "contentWidth";
  const values = [...new Set([...valuesOf(THEME_RANGES.width), DEFAULT_THEME[key] as number])].sort((a, b) => a - b);
  return themePage("Text width…", key, values.map(px));
}

function changeTextSize(step: number): void {
  const { min, max } = THEME_RANGES.fontSize;
  void lib().setTheme({ fontSize: Math.min(max, Math.max(min, lib().theme.fontSize + step)) });
}

const windowAction = (action: WindowAction) => () => void attempt(bridge.windowAction(action));

function closeTopmost(): void {
  const { overlay, closeOverlay } = win();
  const { activeFileId, closeTab } = lib();
  if (overlay) closeOverlay();
  else if (ui().searchOpen) useShellUi.setState({ searchOpen: false });
  else if (activeFileId) void closeTab(activeFileId);
  else windowAction("close")();
}

/** The project's window only. */
const inProject = (commands: Command[]): Command[] =>
  commands.map((c) => ({ ...c, when: () => win().project !== null && (c.when?.() ?? true) }));
const inStartWindow = (): boolean => win().project === null;

const COMMANDS: Command[] = [
  // Project
  { ...MENU.newProject, group: "Project", keywords: ["create", "add"], whileTyping: true, run: () => win().show({ kind: "new-project" }) },
  { ...MENU.openFolder, group: "Project", keywords: ["new", "add"], whileTyping: true, run: () => void attempt(bridge.openFolderAsProject()) },
  { ...MENU.switchProject, group: "Project", keywords: ["open", "go to", "change", "window"], whileTyping: true, page: switchProjectPage },
  {
    id: "rename-project",
    title: () => (inStartWindow() ? "Rename a project…" : "Rename this project…"),
    group: "Project",
    page: () => {
      const { project } = win();
      return project ? renameProjectPage(project) : projectsPage("Rename which project?", (p) => ({ page: () => renameProjectPage(p) }));
    },
  },
  {
    id: "remove-project",
    title: "Remove a project from Filemark…",
    group: "Project",
    keywords: ["delete", "forget"],
    page: () => projectsPage("Remove which project? Its folders on disk are not touched.", (p) => ({ run: () => removeProject(p), preselect: p.id === win().project?.id })),
  },
  { ...MENU.allProjects, group: "Project", keywords: ["start window", "list"], whileTyping: true, when: () => !inStartWindow(), run: () => void attempt(bridge.openStartWindow()) },
  {
    ...MENU.closeWindow,
    title: () => (inStartWindow() ? "Close window" : "Close project"),
    group: "Project",
    keywords: ["window"],
    whileTyping: true,
    inDialogs: true,
    run: windowAction("close"),
  },
  ...inProject([
    { ...MENU.addFolder, group: "Project", run: () => void attempt(bridge.pickFolder()) },
    { ...MENU.addFromGithub, group: "Project", keywords: ["clone", "repository", "repo", "url", "link", "folder"], run: () => win().show({ kind: "github" }) },
    {
      id: "update-from-github",
      title: "Update folders from GitHub",
      group: "Project",
      keywords: ["pull", "fetch", "sync", "refresh"],
      when: () => githubFolders().length > 0,
      run: () => updateFromGithub(),
    },
    {
      id: "remove-folder",
      title: "Remove a folder from this project…",
      group: "Project",
      when: hasFolders,
      page: () => foldersPage("Remove which folder? Your own folders stay on disk.", (f) => ({ run: () => removeFolderAfterAsking(f.id, nameOf(f)) })),
    },
    {
      id: "rename-folder",
      title: "Rename a folder in the sidebar…",
      group: "Project",
      keywords: ["label"],
      when: hasFolders,
      page: () => (several() ? foldersPage("Rename which folder?", (f) => ({ page: () => folderNamePage(f) })) : folderNamePage(folders()[0]!)),
    },
    {
      ...MENU.rescan,
      group: "Project",
      when: hasFolders,
      keywords: ["refresh", "files", "disk"],
      async run() {
        const changed = await attempt(bridge.rescanFolders());
        if (changed === undefined) return;
        win().notify(changed === 0 ? "Everything was up to date." : `Found ${changed} changed file${changed === 1 ? "" : "s"}.`);
      },
    },

    // File
    { ...MENU.goToFile, group: "File", keywords: ["open", "line", "quick open", "quickly open", "file finder", "find file", "fuzzy", "jump"], when: () => Object.keys(lib().files).length > 0, page: goToFilePage },
    { id: "go-to-heading", title: "Go to heading…", group: "File", keywords: ["section", "contents"], when: () => headings().length > 0, page: headingsPage },
    { ...SHELL_COMMANDS.search, id: "search", title: "Search in all files", group: "File", when: hasFolders, keywords: ["find", "text"] },
    ...FIND_COMMANDS,
    ...TREE_COMMANDS,
    ...EDITOR_COMMANDS,
    ...BREADCRUMB_COMMANDS,
    {
      ...SHELL_COMMANDS.focusFilter,
      id: "filter-files",
      title: "Filter files in the sidebar",
      group: "File",
      when: () => filterable().length > 0,
      run() {
        const list = filterable();
        filterFolder((list.find((f) => f.id === activeFile()?.folderId) ?? list[0]!).id);
      },
    },
    {
      id: "filter-folder",
      title: "Filter files of another folder…",
      group: "File",
      when: () => filterable().length > 1,
      page: () => foldersPage("Filter which folder?", (f) => ({ run: () => filterFolder(f.id) }), filterable),
    },
    {
      id: "star",
      title: () => (activeFile()?.starred ? "Unstar this file" : "Star this file"),
      group: "File",
      keywords: ["favourite", "favorite", "bookmark"],
      when: hasFile,
      run: () => lib().toggleStar(activeFile()!.id),
    },
    {
      id: "copy-path",
      title: "Copy path",
      group: "File",
      keywords: ["full", "absolute"],
      when: hasFile,
      async run() {
        await attempt(getHost().fileActions!.copyPath(activeFile()!).then(() => win().notify("Copied the path.")));
      },
    },
    { id: "copy-relative-path", title: "Copy relative path", group: "File", when: hasFile, run: () => copy(activeFile()!.path, "relative path") },
    { id: "copy-name", title: "Copy file name", group: "File", when: hasFile, run: () => copy(activeFile()!.name, "file name") },
    {
      id: "copy-text",
      title: "Copy the whole text of this file",
      group: "File",
      keywords: ["content", "source", "raw"],
      when: hasFile,
      run: async () => copy(await readFileContent(activeFile()!), "text"),
    },
    { ...MENU.exportImages, group: "File", keywords: ["save", "diagram", "chart", "picture", "mermaid", "download"], when: hasFile, run: () => exportShownImages("png") },
    {
      id: "export-images-svg",
      title: "Export all images as SVG…",
      group: "File",
      keywords: ["save", "diagram", "chart", "picture", "mermaid", "vector", "download"],
      when: hasFile,
      run: () => exportShownImages("svg"),
    },
    { id: "show-in-finder", title: "Show in Finder", group: "File", keywords: ["reveal"], when: hasFile, run: () => getHost().fileActions!.reveal(activeFile()!) },
    { id: "open-in-editor", title: "Open in editor", group: "File", keywords: ["edit"], when: hasFile, run: () => getHost().fileActions!.openInEditor(activeFile()!) },
    {
      id: "show-in-sidebar",
      title: "Show this file in the sidebar",
      group: "File",
      keywords: ["reveal", "explorer", "locate"],
      when: hasFile,
      run() {
        showSidebar();
        lib().revealActiveInSidebar();
      },
    },
    {
      id: "playground",
      title: "Open in the web playground",
      group: "File",
      keywords: ["share", "link"],
      when: isMarkdown,
      async run() {
        const result = await openInPlayground(activeFile()!);
        if (result === "too-large") win().notify("This file is too large to share as a link.");
        else win().notify(result === "copied" ? "Opened in the playground. The link is copied." : "This file can't be read right now.");
      },
    },
    { id: "clear-recent", title: "Clear recent files", group: "File", when: () => lib().recentIds.length > 0, run: () => lib().clearRecent() },

    // Tabs
    { id: "go-to-tab", ...SHELL_COMMANDS.jumpToTab, title: "Go to tab…", group: "Tabs", keywords: ["switch", "open files"], when: () => lib().openTabs.length > 1, page: tabsPage },
    { ...SHELL_COMMANDS.nextTab, id: "next-tab", title: "Next tab", group: "Tabs", repeats: true, when: () => lib().openTabs.length > 1 },
    { ...SHELL_COMMANDS.prevTab, id: "previous-tab", title: "Previous tab", group: "Tabs", repeats: true, when: () => lib().openTabs.length > 1 },
    { ...SHELL_COMMANDS.closeTab, id: "close-tab", title: "Close this tab", group: "Tabs", alsoKeys: MENU.close.codes },
    {
      id: "close-other-tabs",
      title: "Close other tabs",
      group: "Tabs",
      when: () => hasFile() && lib().openTabs.length > 1,
      run: () => closeOtherTabs(), // pinned tabs stay
    },
    { id: "close-all-tabs", title: "Close all tabs", group: "Tabs", when: () => lib().openTabs.length > 0, run: closeAllTabs },
    { ...MENU.reopenTab, group: "Tabs", keywords: ["undo", "restore"], whileTyping: true, when: canReopenTab, run: async () => void (await reopenTab()) },
    ...HISTORY_COMMANDS,
    { id: "move-tab-left", title: "Move tab left", group: "Tabs", when: canMove(-1), run: () => moveTab(-1) },
    { id: "move-tab-right", title: "Move tab right", group: "Tabs", when: canMove(1), run: () => moveTab(1) },
    ...GROUP_COMMANDS,
    ...SPLIT_COMMANDS,

    // View
    ...LINK_PREVIEW_COMMANDS,
    {
      ...SHELL_COMMANDS.toggleRaw,
      id: "raw",
      title: () => (activeView(lib()) === "raw" ? "Show rendered view" : "Show raw text"),
      group: "View",
      keywords: ["source", "rendered"],
    },
    {
      id: "github",
      title: () => (isGithub() ? "Leave GitHub view" : "Show as on GitHub"),
      group: "View",
      keywords: ["preview"],
      when: isMarkdown,
      run: () => lib().setViewMode(isGithub() ? "rendered" : "github"),
    },
    {
      ...SHELL_COMMANDS.toggleSidebar,
      id: "sidebar",
      title: () => (sidebarShown() ? "Hide sidebar" : "Show sidebar"),
      run: toggleSidebar,
      group: "View",
    },
    {
      ...SHELL_COMMANDS.toggleToc,
      id: "contents",
      title: () => (lib().tocOpen ? "Hide table of contents" : "Show table of contents"),
      group: "View",
      keywords: ["toc", "outline"],
      when: hasFile,
    },
    { ...SHELL_COMMANDS.toggleTasks, id: "tasks", title: () => (lib().tasksOpen ? "Hide tasks" : "Show tasks"), group: "View", keywords: ["todo", "panel"], when: () => hasFolders() || lib().tasksOpen },
    {
      ...SHELL_COMMANDS.toggleReadingMode,
      id: "reading-mode",
      title: () => (lib().readingMode ? "Leave reading mode" : "Reading mode"),
      group: "View",
      keywords: ["focus"],
    },
    {
      ...SHELL_COMMANDS.toggleFullscreen,
      id: "fullscreen",
      title: () => (lib().fullscreen ? "Show the bars again" : "Hide all bars"),
      group: "View",
      keywords: ["fullscreen", "maximize", "viewer"],
    },
    { id: "expand-all", title: "Expand all folders in the sidebar", group: "View", when: hasFolders, run: () => setAllOpen(true) },
    { id: "collapse-all", title: "Collapse all folders in the sidebar", group: "View", when: hasFolders, run: () => setAllOpen(false) },
    ...READING_COMMANDS,

    // Notes and revisions
    {
      id: "notes",
      title: () => (lib().notesOpen ? "Hide notes" : "Show notes"),
      group: "Notes and revisions",
      keywords: ["review", "panel"],
      when: () => hasFile() || lib().notesOpen,
      run: () => lib().toggleNotesPanel(),
    },
    { id: "copy-notes", title: "Copy all notes", group: "Notes and revisions", when: hasNotes, run: () => copy(ui().notes!.buildExport(), "notes") },
    { id: "clear-notes", title: "Delete all notes of this file", group: "Notes and revisions", when: hasNotes, run: () => ui().notes!.clear() },
    ...REVIEW_COMMANDS,
    {
      id: "revision-mode",
      title: () => (tracked() ? "Turn off revision mode" : "Turn on revision mode"),
      group: "Notes and revisions",
      keywords: ["history", "versions", "changes", "track"],
      when: hasFile,
      run: () => ui().revision!.toggleTracked(),
    },
    { id: "snapshot", title: "Save a revision now", group: "Notes and revisions", keywords: ["snapshot"], when: tracked, run: () => ui().revision!.snapshotNow() },
    {
      id: "history",
      title: () => (ui().revision?.panelOpen ? "Hide revision history" : "Show revision history"),
      group: "Notes and revisions",
      when: tracked,
      run: () => ui().revision!.togglePanel(),
    },
    { id: "compare", title: "Compare revisions", group: "Notes and revisions", keywords: ["diff", "changes"], when: hasRevisions, run: () => ui().revision!.openDiff() },
    { id: "clear-revisions", title: "Delete all revisions of this file", group: "Notes and revisions", when: hasRevisions, run: () => ui().revision!.clearHistory() },
    {
      id: "back-to-live",
      title: "Back to the current text",
      group: "Notes and revisions",
      keywords: ["revision", "leave", "exit"],
      when: () => tracked() && (ui().revision!.preview !== null || ui().revision!.diffOpen),
      run() {
        ui().revision!.exitPreview();
        ui().revision!.closeDiff();
      },
    },
  ]),
  { ...MENU.fullScreen, group: "View", alsoKeys: ["Ctrl+Mod+KeyF"], run: windowAction("full-screen") },

  // Appearance
  {
    id: "light-dark",
    title: () => (isDarkTheme(lib().theme.mode) ? "Switch to light mode" : "Switch to dark mode"),
    group: "Appearance",
    keywords: ["night", "day", "theme", "colour", "color"],
    run: () => lib().setTheme({ mode: isDarkTheme(lib().theme.mode) ? "light" : "dark" }),
  },
  {
    id: "theme",
    title: "Change theme…",
    group: "Appearance",
    keywords: ["colour", "color"],
    page: () => themePage("Theme…", "mode", THEMES.map((t) => ({ value: t.id as Theme["mode"], title: t.label, detail: t.description }))),
  },
  { id: "font", title: "Change font…", group: "Appearance", when: () => !isGithub(), page: () => themePage("Font…", "fontFamily", FONTS.map((f) => ({ value: f, title: f[0]!.toUpperCase() + f.slice(1) }))) },
  { id: "text-bigger", title: "Bigger text", group: "Appearance", keywords: ["font size", "increase"], when: () => !isGithub() && lib().theme.fontSize < THEME_RANGES.fontSize.max, run: () => changeTextSize(1) },
  { id: "text-smaller", title: "Smaller text", group: "Appearance", keywords: ["font size", "decrease"], when: () => !isGithub() && lib().theme.fontSize > THEME_RANGES.fontSize.min, run: () => changeTextSize(-1) },
  { id: "text-size", title: "Text size…", group: "Appearance", keywords: ["font"], when: () => !isGithub(), page: () => themePage("Text size…", "fontSize", valuesOf(THEME_RANGES.fontSize).map(px)) },
  { id: "line-height", title: "Line height…", group: "Appearance", keywords: ["spacing"], when: () => !isGithub(), page: () => themePage("Line height…", "lineHeight", valuesOf(THEME_RANGES.lineHeight).map((value) => ({ value, title: value.toFixed(2) }))) },
  { id: "width", title: "Text width…", group: "Appearance", keywords: ["column", "content"], page: widthPage },
  { id: "reset-appearance", title: "Reset theme, font and sizes", group: "Appearance", keywords: ["default"], run: () => lib().resetTheme() },
  { ...MENU.zoomIn, group: "Appearance", keywords: ["bigger", "window"], whileTyping: true, inDialogs: true, repeats: true, run: windowAction("zoom-in") },
  { ...MENU.zoomOut, group: "Appearance", keywords: ["smaller", "window"], whileTyping: true, inDialogs: true, repeats: true, run: windowAction("zoom-out") },
  { ...MENU.zoomReset, title: "Reset zoom", group: "Appearance", keywords: ["actual size", "100%"], whileTyping: true, inDialogs: true, run: windowAction("zoom-reset") },

  // App
  { ...MENU.palette, group: "App", keywords: ["commands", "actions", "run"], whileTyping: true, listed: false, run: togglePalette },
  { ...MENU.close, title: "Close the dialog, else the tab, else the window", group: "Tabs", whileTyping: true, inDialogs: true, listed: false, run: closeTopmost },
  { ...MENU.help, group: "App", keywords: ["guide", "how", "markdown", "command line"], whileTyping: true, run: () => win().show({ kind: "help" }) },
  { ...MENU.guides, group: "App", keywords: ["how to", "manual", "learn", "help"], run: () => win().show({ kind: "help", topic: "guides" }) },
  {
    id: "open-guide",
    title: "Open a guide…",
    group: "App",
    keywords: ["how to", "manual", "learn", "help"],
    page: () => ({
      placeholder: "Which guide?",
      load: () => GUIDE_NAMES.map((name) => ({ id: name, title: GUIDE_TITLES[name], run: () => win().show({ kind: "guide", name }) })),
    }),
  },
  { ...MENU.shortcuts, group: "App", keywords: ["keys", "help"], run: () => win().show({ kind: "help", topic: "shortcuts" }) },
  { ...MENU.settings, group: "App", keywords: ["options", "preferences"], whileTyping: true, run: () => win().show({ kind: "settings" }) },
  ...SETTINGS_SECTIONS.filter((s) => !BROWSER_ONLY.includes(s.id)).map<Command>((s) => ({
    id: `settings-${s.id}`,
    title: `Settings: ${s.label}`,
    group: "App",
    keywords: ["options", ...(s.id === "shortcuts" ? ["change", "keys", "rebind"] : [])],
    run: () => win().show({ kind: "settings", section: s.id }),
  })),
  ...NEEDS_COMMANDS,
  { id: "settings-file", title: "Open settings file", group: "App", keywords: ["settings.jsonc", "json", "config", "preferences", "edit settings"], run: openSettingsFile },
  { ...MENU.reload, group: "App", keywords: ["refresh", "restart"], whileTyping: true, run: windowAction("reload") },
  { ...MENU.devTools, group: "App", keywords: ["debug", "inspect", "console"], whileTyping: true, inDialogs: true, run: windowAction("dev-tools") },
  { id: "data-folder", title: "Show Filemark's data folder in Finder", group: "App", keywords: ["storage", "state"], run: () => void attempt(bridge.showDataFolder()) },
  { ...MENU.website, group: "App", run: () => getHost().openExternal(LINKS.website) },
  { ...MENU.issue, group: "App", keywords: ["support", "bug", "feedback"], run: () => getHost().openExternal(LINKS.issues) },
];

export const allCommands = (): Command[] => COMMANDS;

export const titleOf = ({ title }: Command): string => (typeof title === "function" ? title() : title);

export function commandById(id: string): Command | undefined {
  return COMMANDS.find((c) => c.id === id);
}

/** From a key, the Mac menu or a button. False when it is not available now. */
export function runCommand(command: Command, e?: KeyboardEvent): boolean {
  if (command.when && !command.when()) return false;
  if (command.run) void command.run(e);
  else togglePage(command);
  return true;
}

let shownPage: { id: string; page: Page } | null = null;

/** The key that opened a list closes it again. */
function togglePage(command: Command): void {
  const { overlay, show, closeOverlay } = win();
  if (overlay?.kind === "palette" && overlay.page && overlay.page === shownPage?.page && shownPage.id === command.id) return closeOverlay();
  shownPage = { id: command.id, page: command.page!() };
  show({ kind: "palette", page: shownPage.page });
}

function togglePalette(): void {
  const { overlay, show, closeOverlay } = win();
  if (overlay?.kind === "palette" && !overlay.page) closeOverlay();
  else show({ kind: "palette" });
}

const RECENT_KEY = "recentCommands";
const RECENT_KEPT = 30;
const RECENT_SHOWN = 5;

async function recentIds(): Promise<string[]> {
  const ids = await attempt(bridge.storageGet("global", RECENT_KEY));
  return Array.isArray(ids) ? (ids as string[]) : [];
}

async function remember(id: string): Promise<void> {
  const next = [id, ...(await recentIds()).filter((other) => other !== id)].slice(0, RECENT_KEPT);
  await attempt(bridge.storageSet("global", RECENT_KEY, next));
}

/** Every command that is available now, the last used ones first. */
/** "⌘K", or the palette's name for search when its key is off. */
const searchKey = (): string => keysOf(commandById("search")!)[0] ?? "Search in all files";

/** A command's explanation: the first sentence of the Help feature it belongs to. */
const EXPLAINED = new Map(FEATURES.flatMap((f) => (f.commands ?? []).map((id) => [id, f.text.split(/(?<=\.)\s/)[0]!] as const)));

export const commandsPage: ListPage = {
  placeholder: "Type a command…",
  get empty() {
    return `No command with that name. To find text inside files: ${searchKey()}.`;
  },
  async load() {
    const recent = await recentIds();
    const available = COMMANDS.filter((c) => c.listed !== false && (c.when?.() ?? true));
    const row = (command: Command, group: string): Choice => ({
      id: command.id,
      title: titleOf(command),
      group,
      keywords: [command.group, ...(command.keywords ?? [])],
      keys: keysOf(command),
      explain: EXPLAINED.get(command.id),
      picked: () => void remember(command.id),
      ...(command.page ? { page: command.page } : { run: () => command.run!() }),
    });
    const used = recent.flatMap((id) => available.find((c) => c.id === id) ?? []).slice(0, RECENT_SHOWN);
    const rest = GROUPS.flatMap((group) => available.filter((c) => c.group === group && !used.includes(c)));
    return [...used.map((c) => row(c, "Recently used")), ...rest.map((c) => row(c, c.group))];
  },
};

function switchProjectPage(): Page {
  return projectsPage(
    "Switch to project…",
    (p) => ({ run: () => void (p.id !== win().project?.id && attempt(bridge.openProject(p.id))) }),
    () => {
      const { project } = win();
      const action = (id: string, title: string, does: Pick<Choice, "run" | "page">): Choice => ({ id, title, group: "Actions", always: true, ...does });
      return [
        { ...action("new", "New project…", { run: () => win().show({ kind: "new-project" }) }), keys: keysOf(commandById(MENU.newProject.id)!) },
        ...(project
          ? [
              action("rename", `Rename "${project.name}"…`, { page: () => renameProjectPage(project) }),
              action("remove", `Remove "${project.name}" from Filemark…`, { run: () => removeProject(project) }),
            ]
          : []),
      ];
    },
  );
}

import { create } from "zustand";
import { getHost, hostStorage } from "./host";
import { FSA_CACHE_MAX_BYTES } from "./fsaCache";
import * as renderGuard from "./renderGuard";
import type { ThemeSettings } from "@filemark/core";
import { DEFAULT_THEME } from "@filemark/core";

/**
 * How a file is shown:
 *  - "rendered": filemark's rich MDX viewer (default)
 *  - "raw": syntax-highlighted source
 *  - "github": GitHub-flavored preview (plain GFM, github-markdown-css) —
 *    markdown files only; falls back to "rendered" for other types.
 */
export type ViewMode = "rendered" | "raw" | "github";

export interface LibraryFile {
  id: string;
  name: string;
  ext: string;
  path: string;
  folderId: string | null;
  size: number;
  starred?: boolean;
  tags?: string[];
  lastOpenedAt?: number;
  content?: string;
  /** Absolute URL when the file originated from a file:// interception. */
  sourceUrl?: string;
  /** The file is gone from disk but still has a tab. Set by hosts that watch
   *  folders; the tab recovers when the file comes back. */
  missing?: boolean;
}

export interface LibraryFolder {
  id: string;
  name: string;
  /** User-chosen display name. Falls back to `name` when absent. Lets the
   *  user disambiguate two dropped folders with the same on-disk name
   *  (e.g. `~/work/notes` vs `~/personal/notes` → "Work notes" / "Personal
   *  notes"). Sidebar uses this for display + tooltip. */
  label?: string;
  /** Present only for the session; FS handles can't be serialized to JSON. */
  handle?: FileSystemDirectoryHandle;
  /** Live file handles keyed by file id — session only. */
  fileHandles?: Map<string, FileSystemFileHandle>;
  /** Serialized handle id for permission re-grant. */
  handleId: string;
  addedAt: number;
  /**
   * Absolute disk path of the folder. Chrome's FSA API intentionally hides
   * this; the user pastes it once to unlock "Open in editor" / "Reveal in
   * Finder". When present, children reconstruct absolute paths as
   * `rootPath + "/" + file.path`.
   */
  rootPath?: string;
  /**
   * "fsa" = picked via the Open Folder button, lives in a handle that the
   * user can reconnect. "drop" = dropped as a directory, contents were
   * read into memory and persisted; no handle, no reconnect dance.
   */
  kind?: "fsa" | "drop";
  /** The folder is not on disk right now. Set by hosts that watch folders. */
  missing?: boolean;
}

/** Where to scroll in the active file: a task row, or any source position. */
export type ScrollTarget = { fileId: string; rev: number } & (
  | { kind: "task"; line: number }
  | { kind: "source"; line?: number; heading?: string }
);

export interface LibraryState {
  files: Record<string, LibraryFile>;
  folders: Record<string, LibraryFolder>;
  /** The file rendered in the viewer right now. Also the id of the active tab. */
  activeFileId: string | null;
  /** Ordered list of open tabs (file ids). First click on a file adds it
   *  here; closing a tab removes it. */
  openTabs: string[];
  recentIds: string[];
  searchQuery: string;
  selectedTag: string | null;
  theme: ThemeSettings;
  sidebarOpen: boolean;
  /** In a narrow window the sidebar is a drawer over the page. Closing that
   *  drawer sets this, not the saved sidebarOpen; it is never saved and is
   *  cleared when the window is wide again. */
  sidebarDrawerClosed: boolean;
  /** Sidebar pixel width — drag the resize handle on the right edge to
   *  adjust. Persisted across reloads. Clamped to
   *  [SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH] on every set. */
  sidebarWidth: number;
  tocOpen: boolean;
  hydrated: boolean;
  /** Set by a guarded hydrate when the last active file froze the tab on its
   *  previous load: it stays a tab but is NOT made active, and the shell shows
   *  a "didn't reopen X" banner. Null otherwise. See renderGuard.ts. */
  skippedFile: { id: string; name: string } | null;
  /** Incremented whenever live FSA handles come online or go away.
   *  Subscribers (Viewer, Sidebar) include this in their deps to retry. */
  sessionRev: number;
  /** How each file is shown, by id: only the files that are not "rendered",
   *  the last one changed at the end. Read it with `viewOfFile`. */
  fileViews: Record<string, ViewMode>;
  /** Hides sidebar + topbar + TOC so the viewer fills the window. */
  fullscreen: boolean;
  /** Reading mode — hides Sidebar + TaskPanel; keeps TopBar + TabStrip.
   *  Softer "expand viewer" mode for distraction-free reading. */
  readingMode: boolean;
  /** When true, the Viewer re-reads the active file every `autoRefreshMs`. */
  autoRefresh: boolean;
  /** Interval in ms for autoRefresh. Default 2000. */
  autoRefreshMs: number;
  /** Sidebar top-level section open state. Keys: "starred" | "recent"
   *  | `folder:<id>` | "orphans". Missing key = open (default). */
  sidebarSections: Record<string, boolean>;
  /** Sidebar nested-folder tree collapse state. Keys are tree-path strings
   *  (e.g. "docs/api"). Missing key = expanded (default). */
  sidebarTreeCollapsed: Record<string, boolean>;
  /** Task panel (right-edge cross-file task dashboard) open/closed. */
  tasksOpen: boolean;
  /** Notes panel (ephemeral AI-review notes) open/closed. Not persisted —
   *  notes themselves are in-memory only (see notes/NotesContext). */
  notesOpen: boolean;
  /** The Viewer's CURRENT rendered markdown for the active file + which file it
   *  belongs to. The Viewer holds content in local state and re-reads it on
   *  refresh WITHOUT writing back to `files[id].content` (that stays the
   *  initially-loaded text). Revision mode needs the live text, so the Viewer
   *  publishes it here on every (re)load. Ephemeral. */
  liveSource: string;
  liveSourceId: string | null;
  /** Ephemeral scroll target — { fileId, taskLine } bumped whenever a
   *  panel row is clicked. Viewer watches this + scrolls into view when
   *  the active file matches. Bumped to null after the scroll fires so
   *  the same target can be re-triggered later. */
  scrollTarget: ScrollTarget | null;
  /** Bumped per file when the host reports new bytes on disk. The Viewer
   *  re-reads that file only, keeping its scroll position. */
  fileRevs: Record<string, number>;
  /** Counter bumped whenever the user asks "reveal active file in
   *  sidebar" (toolbar button or shortcut). Sidebar listens for changes
   *  → expands every parent folder along the path, scrolls the row into
   *  view, then briefly flashes it. */
  revealRequest: number;

  /** Ephemeral request to open the search palette pre-scoped to one
   *  folder. `{ folderId, rev }` — Shell listens for `rev` changes,
   *  opens the palette with `searchScope = folderId`. Cleared on
   *  pickup. */
  scopedSearchRequest: { folderId: string; rev: number } | null;
  requestScopedSearch(folderId: string): void;

  setActive(id: string | null): Promise<void>;
  /** Give each file a tab and a place in Recent, without switching to any. */
  openInTabs(ids: string[]): Promise<void>;
  closeTab(id: string): Promise<void>;
  nextTab(): void;
  prevTab(): void;
  reorderTabs(fromId: string, toId: string, placement?: "before" | "after"): void;
  addFiles(files: LibraryFile[]): Promise<void>;
  addFolder(folder: LibraryFolder, files: LibraryFile[]): Promise<void>;
  /**
   * Re-walk an FSA-backed folder on disk and reconcile the library —
   * picks up files added since the folder was dropped, drops files the
   * user has deleted. Noop for non-FSA folders or when the handle isn't
   * in sessionHandles (user hasn't re-granted permission this session).
   * Returns the number of files added and removed.
   */
  rescanFolder(folderId: string): Promise<{ added: number; removed: number }>;
  /**
   * Persist a single file's freshest text into `files[id].content` (and IDB)
   * so it renders after a reload WITHOUT a live FSA handle. Chrome resets FSA
   * permission to "prompt" every page load, so a cached copy is the only way
   * folder files stay viewable offline. No-op when the content is unchanged.
   */
  cacheFileContent(fileId: string, content: string): void;
  /**
   * Backfill cached content for every file in an FSA folder that has a live
   * session handle but no cached text yet. Runs after a successful (re)connect
   * so that ONE reconnect breaks the reload→reconnect cycle: subsequent
   * reloads read the cached copy instead of demanding permission again.
   */
  cacheFolderContent(folderId: string): Promise<void>;
  setFolderRootPath(folderId: string, rootPath: string): Promise<void>;
  setFolderLabel(folderId: string, label: string | null): Promise<void>;
  toggleStar(id: string): Promise<void>;
  setTags(id: string, tags: string[]): Promise<void>;
  setSearchQuery(q: string): void;
  setSelectedTag(tag: string | null): void;
  setTheme(patch: Partial<ThemeSettings>): Promise<void>;
  resetTheme(): Promise<void>;
  hydrateTheme(): Promise<void>;
  /** Restore how each file was shown — used by the injected file:// viewer,
   *  which seeds state directly and skips full hydrate. */
  hydrateFileViews(): Promise<void>;
  /** In a narrow window, while the setting is on, only opens or closes the drawer. */
  toggleSidebar(): void;
  /** The saved setting itself; also opens a closed drawer. */
  setSidebarOpen(open: boolean): void;
  closeSidebarDrawer(): void;
  setSidebarWidth(px: number): void;
  toggleToc(): void;
  toggleFullscreen(): void;
  toggleReadingMode(): void;
  toggleAutoRefresh(): void;
  setAutoRefreshMs(ms: number): void;
  toggleTasksPanel(): void;
  setTasksOpen(v: boolean): void;
  toggleNotesPanel(): void;
  openNotesPanel(): void;
  /** Publish the Viewer's live rendered content for the active file (for
   *  revision capture). */
  setLiveSource(fileId: string, text: string): void;
  /** Trigger a scroll-to-line inside the Viewer. Sets `scrollTarget`
   *  with a fresh `rev` so repeated clicks on the same row re-trigger. */
  openTaskLocation(fileId: string, line: number): Promise<void>;
  /** Open a file and scroll to a source line or a heading (slug or text). */
  openLocation(
    fileId: string,
    at: { line?: number; heading?: string },
  ): Promise<void>;
  setSidebarSection(key: string, open: boolean): void;
  setSidebarTreeCollapsed(path: string, collapsed: boolean): void;
  /** Bulk-update both maps — used by the sidebar's "Collapse all" button. */
  setSidebarCollapseState(
    sections: Record<string, boolean>,
    tree: Record<string, boolean>
  ): void;
  /** Reveal the active file in the sidebar — opens its folder section,
   *  expands every parent folder along the path, and bumps revealRequest
   *  so Sidebar can scroll the row into view + flash. */
  revealActiveInSidebar(): void;
  /** Changes how the active file is shown; other files keep their view. */
  setViewMode(mode: ViewMode): void;
  /** Changes how these files are shown, by id. */
  setFileViews(patch: Record<string, ViewMode>): void;
  removeFolder(folderId: string): Promise<void>;
  removeFile(fileId: string): Promise<void>;
  clearAll(): Promise<void>;
  /** Close every open tab and clear the active file, keeping the library.
   *  Used by Options → Recovery when a document hangs the viewer on reopen. */
  closeAllTabs(): Promise<void>;
  clearRecent(): Promise<void>;
  clearDropped(): Promise<void>;
  /** `guardRestore` (viewer app only): consult the render guard before
   *  restoring the active file, and arm it for the file being restored.
   *  Options and other hydrate callers leave it off so they never consume or
   *  create guard entries. */
  hydrate(opts?: { guardRestore?: boolean }): Promise<void>;
  /** Hide the "didn't reopen X" banner. */
  dismissSkipped(): void;
}

/** Storage keys of the library. A host may serve some of them itself. */
export const KEYS = {
  files: "lib:files",
  folders: "lib:folders",
  recent: "lib:recent",
  active: "lib:active",
  tabs: "lib:tabs",
  ui: "lib:ui",
  views: "lib:views",
};

interface UIPrefs {
  sidebarOpen: boolean;
  sidebarWidth?: number;
  tocOpen: boolean;
  fullscreen: boolean;
  readingMode?: boolean;
  autoRefresh?: boolean;
  autoRefreshMs?: number;
  sidebarSections?: Record<string, boolean>;
  sidebarTreeCollapsed?: Record<string, boolean>;
  tasksOpen?: boolean;
}

function persistUI(s: {
  sidebarOpen: boolean;
  sidebarWidth: number;
  tocOpen: boolean;
  fullscreen: boolean;
  readingMode: boolean;
  autoRefresh: boolean;
  autoRefreshMs: number;
  sidebarSections: Record<string, boolean>;
  sidebarTreeCollapsed: Record<string, boolean>;
  tasksOpen: boolean;
}) {
  hostStorage
    .set(KEYS.ui, {
      sidebarOpen: s.sidebarOpen,
      sidebarWidth: s.sidebarWidth,
      tocOpen: s.tocOpen,
      fullscreen: s.fullscreen,
      readingMode: s.readingMode,
      autoRefresh: s.autoRefresh,
      autoRefreshMs: s.autoRefreshMs,
      sidebarSections: s.sidebarSections,
      sidebarTreeCollapsed: s.sidebarTreeCollapsed,
      tasksOpen: s.tasksOpen,
    })
    .catch(() => {});
}

/** Files whose view is kept; the ones changed longest ago go first. */
const VIEWS_KEPT = 500;

/** How a file is shown. */
export const viewOfFile = (s: Pick<LibraryState, "fileViews">, id: string | null | undefined): ViewMode =>
  (id && s.fileViews[id]) || "rendered";
/** How the active file is shown. */
export const activeView = (s: Pick<LibraryState, "fileViews" | "activeFileId">): ViewMode => viewOfFile(s, s.activeFileId);

function withViews(views: Record<string, ViewMode>, patch: Record<string, ViewMode>): Record<string, ViewMode> {
  const next = { ...views };
  for (const [id, view] of Object.entries(patch)) {
    // Taken out first, so it goes to the end as the newest.
    delete next[id];
    if (view !== "rendered") next[id] = view;
  }
  return Object.fromEntries(Object.entries(next).slice(-VIEWS_KEPT));
}

/** One write after the other, each on top of what is stored: other tabs of the
 *  browser keep their files' views in the same place. */
let viewsSaved: Promise<void> = Promise.resolve();
function persistViews(patch: Record<string, ViewMode>): void {
  viewsSaved = viewsSaved
    .then(async () => {
      const stored = await hostStorage.get<Record<string, ViewMode>>(KEYS.views);
      await hostStorage.set(KEYS.views, withViews(stored ?? {}, patch));
    })
    .catch(() => {});
}

/** Below Tailwind's md (768 px) the sidebar is a drawer over the page; see Shell. */
export const DRAWER_QUERY = "(max-width: 767.98px)";
export const isDrawerWidth = (): boolean => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(DRAWER_QUERY).matches;

export const SIDEBAR_MIN_WIDTH = 180;
export const SIDEBAR_MAX_WIDTH = 600;
export const SIDEBAR_DEFAULT_WIDTH = 256;

function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(px)));
}

export const useLibrary = create<LibraryState>((set, get) => ({
  files: {},
  folders: {},
  activeFileId: null,
  openTabs: [],
  recentIds: [],
  searchQuery: "",
  selectedTag: null,
  theme: DEFAULT_THEME,
  sidebarOpen: true,
  sidebarDrawerClosed: false,
  sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
  tocOpen: true,
  hydrated: false,
  skippedFile: null,
  sessionRev: 0,
  fileViews: {},
  fullscreen: false,
  readingMode: false,
  autoRefresh: false,
  autoRefreshMs: 2000,
  sidebarSections: {},
  sidebarTreeCollapsed: {},
  tasksOpen: false,
  notesOpen: false,
  liveSource: "",
  liveSourceId: null,
  scrollTarget: null,
  fileRevs: {},
  revealRequest: 0,
  scopedSearchRequest: null,

  requestScopedSearch(folderId) {
    set((s) => ({
      scopedSearchRequest: {
        folderId,
        rev: (s.scopedSearchRequest?.rev ?? 0) + 1,
      },
    }));
  },

  dismissSkipped() {
    set({ skippedFile: null });
  },

  async hydrate(opts) {
    const [files, folders, recent, theme, active, tabs, ui, views] = await Promise.all([
      hostStorage.get<Record<string, LibraryFile>>(KEYS.files),
      hostStorage.get<Record<string, LibraryFolder>>(KEYS.folders),
      hostStorage.get<string[]>(KEYS.recent),
      getHost().theme.get(),
      hostStorage.get<string>(KEYS.active),
      hostStorage.get<string[]>(KEYS.tabs),
      hostStorage.get<UIPrefs>(KEYS.ui),
      hostStorage.get<Record<string, ViewMode>>(KEYS.views),
    ]);
    // Filter saved tabs to those whose file still exists, or a page of the host.
    const allFiles = files ?? {};
    const isTab = (id: string) => !!allFiles[id] || !!getHost().pages?.tabOf(id);
    const savedTabs = (tabs ?? []).filter(isTab);
    let savedActive: string | null =
      active && isTab(active) ? active : savedTabs[0] ?? null;
    let skippedFile: { id: string; name: string } | null = null;
    if (opts?.guardRestore && savedActive && allFiles[savedActive]) {
      const frozen = await renderGuard.takeFrozen(savedActive);
      if (frozen) {
        skippedFile = { id: savedActive, name: allFiles[savedActive].name };
        if (!savedTabs.includes(savedActive)) savedTabs.unshift(savedActive);
        savedActive = null;
        await hostStorage.set(KEYS.active, null);
      } else {
        await renderGuard.arm(savedActive, allFiles[savedActive].name);
      }
    }
    // If the active file isn't in the tab list, inject it so we never have
    // an "active file with no tab" discrepancy.
    const openTabs =
      savedActive && !savedTabs.includes(savedActive)
        ? [savedActive, ...savedTabs]
        : savedTabs;
    set({
      files: allFiles,
      folders: folders ?? {},
      recentIds: recent ?? [],
      theme: { ...DEFAULT_THEME, ...(theme ?? {}) },
      activeFileId: savedActive,
      openTabs,
      skippedFile,
      sidebarOpen: ui?.sidebarOpen ?? true,
      sidebarWidth: clampSidebarWidth(
        ui?.sidebarWidth ?? SIDEBAR_DEFAULT_WIDTH,
      ),
      tocOpen: ui?.tocOpen ?? true,
      fullscreen: ui?.fullscreen ?? false,
      readingMode: ui?.readingMode ?? false,
      autoRefresh: ui?.autoRefresh ?? false,
      autoRefreshMs: ui?.autoRefreshMs ?? 2000,
      sidebarSections: ui?.sidebarSections ?? {},
      sidebarTreeCollapsed: ui?.sidebarTreeCollapsed ?? {},
      tasksOpen: ui?.tasksOpen ?? false,
      fileViews: views ?? {},
      hydrated: true,
    });
  },

  async setActive(id) {
    const prev = get().activeFileId;
    set({ activeFileId: id });
    // Skip IDB write + downstream mutations when the id didn't change —
    // that avoids recreating the `files` map and re-firing every
    // file-subscribed selector for a no-op activation.
    if (id === prev) return;
    // Arm the render guard before the Viewer renders this file, so a file that
    // freezes the tab is skipped on the next load (see renderGuard.ts).
    const target = id ? get().files[id] : undefined;
    if (id && target) await renderGuard.arm(id, target.name);
    await hostStorage.set(KEYS.active, id);
    if (!id) return;
    const state = get();

    // Open-tabs list: if the file isn't already a tab, append it.
    // Clicking an existing tab or sidebar file that's already open does NOT
    // reorder tabs — tabs stay where the user put them.
    let openTabs = state.openTabs;
    if (!openTabs.includes(id)) {
      openTabs = [...openTabs, id];
      await hostStorage.set(KEYS.tabs, openTabs);
    }

    // Recent is a stable list — a file keeps its slot once added. Only brand
    // new files are prepended. Clicking around in Recent never reshuffles.
    let recent = state.recentIds;
    // A page of the host (Settings) is no file to come back to.
    if (!recent.includes(id) && !getHost().pages?.tabOf(id)) {
      recent = [id, ...recent].slice(0, 20);
      await hostStorage.set(KEYS.recent, recent);
    }

    const file = state.files[id];
    if (file) {
      const updated = {
        ...state.files,
        [id]: { ...file, lastOpenedAt: Date.now() },
      };
      set({ files: updated, recentIds: recent, openTabs });
      await hostStorage.set(KEYS.files, updated);
    } else {
      set({ recentIds: recent, openTabs });
    }
  },

  async openInTabs(ids) {
    const state = get();
    const add = (list: string[]) => [...new Set(ids)].filter((id) => !list.includes(id));
    const openTabs = [...state.openTabs, ...add(state.openTabs)];
    const recentIds = [...add(state.recentIds), ...state.recentIds].slice(0, 20);
    set({ openTabs, recentIds });
    await Promise.all([hostStorage.set(KEYS.tabs, openTabs), hostStorage.set(KEYS.recent, recentIds)]);
  },

  async closeTab(id) {
    if (!get().openTabs.includes(id)) return;
    // Unsaved text: the host asks first, and may keep the tab.
    const editor = getHost().editor;
    if (editor && !(await editor.canClose([id]))) return;
    const state = get();
    const idx = state.openTabs.indexOf(id);
    if (idx < 0) return;
    const nextTabs = state.openTabs.filter((x) => x !== id);
    let nextActive = state.activeFileId;
    if (state.activeFileId === id) {
      // Prefer the tab that was to the right, then to the left, then null.
      nextActive = nextTabs[idx] ?? nextTabs[idx - 1] ?? null;
    }
    set({ openTabs: nextTabs, activeFileId: nextActive });
    await hostStorage.set(KEYS.tabs, nextTabs);
    await hostStorage.set(KEYS.active, nextActive);
  },

  nextTab() {
    const s = get();
    if (!s.activeFileId || s.openTabs.length < 2) return;
    const i = s.openTabs.indexOf(s.activeFileId);
    const next = s.openTabs[(i + 1) % s.openTabs.length];
    get().setActive(next);
  },

  prevTab() {
    const s = get();
    if (!s.activeFileId || s.openTabs.length < 2) return;
    const i = s.openTabs.indexOf(s.activeFileId);
    const prev = s.openTabs[(i - 1 + s.openTabs.length) % s.openTabs.length];
    get().setActive(prev);
  },

  reorderTabs(fromId, toId, placement = "before") {
    const s = get();
    const from = s.openTabs.indexOf(fromId);
    const to = s.openTabs.indexOf(toId);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...s.openTabs];
    const [moved] = next.splice(from, 1);
    // After splice the index of `toId` shifts left by 1 if it was after
    // `from` in the original list. Recompute relative to the spliced array.
    const newToIdx = next.indexOf(toId);
    const insertAt = placement === "after" ? newToIdx + 1 : newToIdx;
    next.splice(insertAt, 0, moved);
    set({ openTabs: next });
    hostStorage.set(KEYS.tabs, next).catch(() => {});
  },

  async addFiles(incoming) {
    const state = get();
    const next = { ...state.files };
    for (const f of incoming) next[f.id] = { ...next[f.id], ...f };
    set({ files: next });
    await hostStorage.set(KEYS.files, next);
  },

  async addFolder(folder, files) {
    const state = get();
    const nextFolders = {
      ...state.folders,
      [folder.id]: folder,
    };
    const nextFiles = { ...state.files };
    for (const f of files) nextFiles[f.id] = { ...nextFiles[f.id], ...f };

    // Seed the sidebar collapse map so every nested folder under this
    // newly-added drop starts collapsed. Without this, the global
    // default (missing key = expanded) would pop the entire tree open
    // the moment the folder is added — overwhelming for deep repos.
    // Existing entries (user already toggled them open before) are
    // preserved.
    const nextCollapsed = { ...state.sidebarTreeCollapsed };
    for (const f of files) {
      const segs = f.path.split("/").slice(0, -1);
      for (let i = 1; i <= segs.length; i++) {
        const p = segs.slice(0, i).join("/");
        if (!(p in nextCollapsed)) nextCollapsed[p] = true;
      }
    }

    set({
      folders: nextFolders,
      files: nextFiles,
      sidebarTreeCollapsed: nextCollapsed,
    });

    // Persist without handle / fileHandles (non-serializable).
    const persisted: Record<string, LibraryFolder> = {};
    for (const [id, fo] of Object.entries(nextFolders)) {
      persisted[id] = {
        id: fo.id,
        name: fo.name,
        handleId: fo.handleId,
        addedAt: fo.addedAt,
        rootPath: fo.rootPath,
        kind: fo.kind,
      };
    }
    await hostStorage.set(KEYS.folders, persisted);
    await hostStorage.set(KEYS.files, nextFiles);
  },

  async rescanFolder(folderId) {
    // Dynamic import to avoid circular dep between store.ts and fs.ts.
    const { walkDirectory } = await import("./fs");
    const { sessionHandles } = await import("./sessionHandles");

    // fs.ts keeps fileExt() private; duplicate the two-liner here to
    // avoid exporting it purely for this one call site.
    const fileExt = (name: string): string => {
      const i = name.lastIndexOf(".");
      return i === -1 ? "" : name.slice(i + 1).toLowerCase();
    };

    const state = get();
    const folder = state.folders[folderId];
    if (!folder) return { added: 0, removed: 0 };

    const dir = sessionHandles.getDir(folderId);
    if (!dir) return { added: 0, removed: 0 };

    let entries: Awaited<ReturnType<typeof walkDirectory>>;
    try {
      entries = await walkDirectory(dir);
    } catch {
      return { added: 0, removed: 0 };
    }

    // Rebuild the on-disk file set keyed by the same id scheme
    // (`<folderId>:<relativePath>`) that pickFolder / folderFromHandle use.
    const currentState = get();
    const onDiskFiles: LibraryFile[] = [];
    const newFileHandles = new Map<string, FileSystemFileHandle>();
    for (const e of entries) {
      const fid = `${folderId}:${e.path}`;
      const name = e.path.split("/").pop() ?? e.path;
      const prev = currentState.files[fid];
      onDiskFiles.push({
        id: fid,
        name,
        ext: fileExt(name),
        path: e.path,
        folderId,
        // Preserve user-specific state (tags, starred, lastOpenedAt, size)
        // from any previously-known row; reset on genuinely-new files.
        size: prev?.size ?? 0,
        ...(prev?.starred !== undefined && { starred: prev.starred }),
        ...(prev?.tags && { tags: prev.tags }),
        ...(prev?.lastOpenedAt !== undefined && { lastOpenedAt: prev.lastOpenedAt }),
        // Keep the cached offline copy across rescans. New files (no prev)
        // have none yet — cacheFolderContent backfills them after the rescan.
        ...(prev?.content !== undefined && { content: prev.content }),
      });
      newFileHandles.set(fid, e.handle);
    }

    const onDiskIds = new Set(onDiskFiles.map((f) => f.id));
    const prevIdsForFolder = Object.values(currentState.files)
      .filter((f) => f.folderId === folderId)
      .map((f) => f.id);

    const addedCount = onDiskFiles.filter(
      (f) => !currentState.files[f.id],
    ).length;
    const removedIds = prevIdsForFolder.filter((id) => !onDiskIds.has(id));
    const removedCount = removedIds.length;
    if (addedCount === 0 && removedCount === 0) {
      // Idempotent no-op branch — CRITICAL for auto-refresh to feel
      // silent. Bumping `sessionRev` here would re-run every subscriber
      // (Viewer's load effect keyed on [file.id, sessionRev]) and cause
      // a visible loading flash on every poll tick, even when nothing
      // changed on disk.
      //
      // Old handles remain valid between walkDirectory calls (same
      // on-disk file → same semantic handle), so keeping the previously
      // registered fileHandles map is safe. If a file IS moved / renamed
      // / deleted, the diff above captures it and we hit the full
      // apply-changes path below.
      return { added: 0, removed: 0 };
    }

    // Apply add + remove atomically.
    const nextFiles = { ...currentState.files };
    for (const id of removedIds) delete nextFiles[id];
    for (const f of onDiskFiles) nextFiles[f.id] = f;

    // Close any tabs that pointed to removed files.
    const nextOpenTabs = currentState.openTabs.filter(
      (id) => !removedIds.includes(id),
    );
    const nextActive =
      currentState.activeFileId && removedIds.includes(currentState.activeFileId)
        ? (nextOpenTabs[0] ?? null)
        : currentState.activeFileId;
    const nextRecent = currentState.recentIds.filter(
      (id: string) => !removedIds.includes(id),
    );

    set({
      files: nextFiles,
      openTabs: nextOpenTabs,
      activeFileId: nextActive,
      recentIds: nextRecent,
    });
    await hostStorage.set(KEYS.recent, nextRecent);

    sessionHandles.register(folderId, dir, newFileHandles);
    useLibrary.setState((s) => ({ sessionRev: s.sessionRev + 1 }));

    await hostStorage.set(KEYS.files, nextFiles);

    // Backfill offline cache for the newly-discovered files so they survive
    // the next reload without a re-grant. Fire-and-forget — the added/removed
    // count is already accurate.
    if (addedCount > 0) void get().cacheFolderContent(folderId);

    return { added: addedCount, removed: removedCount };
  },

  cacheFileContent(fileId, content) {
    const state = get();
    const f = state.files[fileId];
    // Skip when the file is gone or the cache already matches — avoids a
    // needless re-render + IDB write on every view of an unchanged file.
    if (!f || f.content === content) return;
    if (content.length > FSA_CACHE_MAX_BYTES) return;
    const nextFiles = { ...state.files, [fileId]: { ...f, content } };
    set({ files: nextFiles });
    void hostStorage.set(KEYS.files, nextFiles);
  },

  async cacheFolderContent(folderId) {
    const { sessionHandles } = await import("./sessionHandles");
    const { readFileAsText } = await import("./fs");
    const state = get();
    // Only files still missing a cached copy — already-cached files are left
    // as-is (a per-view read refreshes those). One live handle required.
    const pending = Object.values(state.files).filter(
      (f) => f.folderId === folderId && f.content === undefined,
    );
    if (pending.length === 0) return;
    let changed = false;
    const nextFiles = { ...state.files };
    for (const f of pending) {
      if (!f.folderId) continue;
      const handle = sessionHandles.getFile(f.folderId, f.id);
      if (!handle) continue;
      try {
        const file = await handle.getFile();
        if (file.size > FSA_CACHE_MAX_BYTES) continue;
        const text = await readFileAsText(handle);
        nextFiles[f.id] = { ...nextFiles[f.id], content: text, size: file.size };
        changed = true;
      } catch {
        /* unreadable file — skip; it can still open live via the handle */
      }
    }
    if (!changed) return;
    set({ files: nextFiles });
    await hostStorage.set(KEYS.files, nextFiles);
  },

  async setFolderLabel(folderId, label) {
    const state = get();
    const folder = state.folders[folderId];
    if (!folder) return;
    const trimmed = (label ?? "").trim();
    const nextLabel = trimmed === "" ? undefined : trimmed;
    const next = {
      ...state.folders,
      [folderId]: { ...folder, label: nextLabel },
    };
    set({ folders: next });

    const persisted: Record<string, LibraryFolder> = {};
    for (const [id, fo] of Object.entries(next)) {
      persisted[id] = {
        id: fo.id,
        name: fo.name,
        ...(fo.label !== undefined && { label: fo.label }),
        handleId: fo.handleId,
        addedAt: fo.addedAt,
        rootPath: fo.rootPath,
      };
    }
    await hostStorage.set(KEYS.folders, persisted);
  },

  async setFolderRootPath(folderId, rootPath) {
    const state = get();
    const folder = state.folders[folderId];
    if (!folder) return;
    const normalized = rootPath.trim().replace(/\/+$/, "");
    const next = {
      ...state.folders,
      [folderId]: { ...folder, rootPath: normalized || undefined },
    };
    set({ folders: next });

    const persisted: Record<string, LibraryFolder> = {};
    for (const [id, fo] of Object.entries(next)) {
      persisted[id] = {
        id: fo.id,
        name: fo.name,
        ...(fo.label !== undefined && { label: fo.label }),
        handleId: fo.handleId,
        addedAt: fo.addedAt,
        rootPath: fo.rootPath,
      };
    }
    await hostStorage.set(KEYS.folders, persisted);
  },

  async toggleStar(id) {
    const { files } = get();
    const f = files[id];
    if (!f) return;
    const updated = { ...files, [id]: { ...f, starred: !f.starred } };
    set({ files: updated });
    await hostStorage.set(KEYS.files, updated);
  },

  async setTags(id, tags) {
    const { files } = get();
    const f = files[id];
    if (!f) return;
    const updated = { ...files, [id]: { ...f, tags } };
    set({ files: updated });
    await hostStorage.set(KEYS.files, updated);
  },

  setSearchQuery(q) {
    set({ searchQuery: q });
  },

  setSelectedTag(tag) {
    set({ selectedTag: tag });
  },

  async setTheme(patch) {
    const next = { ...get().theme, ...patch };
    set({ theme: next });
    await getHost().theme.set(next);
  },

  async resetTheme() {
    set({ theme: { ...DEFAULT_THEME } });
    await getHost().theme.set(DEFAULT_THEME);
  },

  // Restore just the persisted theme without touching files/tabs/UI. The
  // injected content-script viewer seeds its own state and skips the full
  // IDB hydrate(), so it calls this to recover the saved theme on reload.
  async hydrateTheme() {
    const stored = await getHost().theme.get();
    if (stored) set({ theme: { ...DEFAULT_THEME, ...stored } });
  },

  async hydrateFileViews() {
    const views = await hostStorage.get<Record<string, ViewMode>>(KEYS.views).catch(() => null);
    // What was switched while this was read stays.
    if (views) set((s) => ({ fileViews: { ...views, ...s.fileViews } }));
  },

  toggleSidebar() {
    const s = get();
    if (s.sidebarOpen && isDrawerWidth()) set({ sidebarDrawerClosed: !s.sidebarDrawerClosed });
    else get().setSidebarOpen(!s.sidebarOpen);
  },

  setSidebarOpen(open) {
    const changed = get().sidebarOpen !== open;
    set({ sidebarOpen: open, sidebarDrawerClosed: false });
    if (changed) persistUI(get());
  },

  closeSidebarDrawer() {
    set({ sidebarDrawerClosed: true });
  },

  setSidebarWidth(px) {
    const next = clampSidebarWidth(px);
    if (next === get().sidebarWidth) return;
    set({ sidebarWidth: next });
    persistUI(get());
  },

  toggleToc() {
    set((s) => ({ tocOpen: !s.tocOpen }));
    persistUI(get());
  },

  toggleFullscreen() {
    set((s) => ({ fullscreen: !s.fullscreen }));
    persistUI(get());
  },

  toggleReadingMode() {
    set((s) => ({ readingMode: !s.readingMode }));
    persistUI(get());
  },

  toggleAutoRefresh() {
    set((s) => ({ autoRefresh: !s.autoRefresh }));
    persistUI(get());
  },

  setAutoRefreshMs(ms) {
    set({ autoRefreshMs: Math.max(250, ms) });
    persistUI(get());
  },

  toggleTasksPanel() {
    set((s) => ({ tasksOpen: !s.tasksOpen }));
    persistUI(get());
  },

  // Notes panel is ephemeral UI — not persisted (notes are in-memory only).
  toggleNotesPanel() {
    set((s) => ({ notesOpen: !s.notesOpen }));
  },
  openNotesPanel() {
    set({ notesOpen: true });
  },

  setLiveSource(fileId, text) {
    // Skip redundant writes — the Viewer's content effect can fire with
    // identical text on unrelated re-renders.
    const s = get();
    if (s.liveSourceId === fileId && s.liveSource === text) return;
    set({ liveSource: text, liveSourceId: fileId });
  },

  setTasksOpen(v) {
    set({ tasksOpen: v });
    persistUI(get());
  },

  async openTaskLocation(fileId, line) {
    // Activate the target file (no-op if already active).
    const st = get();
    if (st.activeFileId !== fileId) {
      await st.setActive(fileId);
    }
    // Bump scrollTarget with a monotonically-increasing rev so repeated
    // clicks on the same row re-trigger the scroll even when fileId+line
    // are unchanged. Viewer watches rev as a dep.
    const rev = (get().scrollTarget?.rev ?? 0) + 1;
    set({ scrollTarget: { kind: "task", fileId, line, rev } });
  },

  async openLocation(fileId, at) {
    if (get().activeFileId !== fileId) await get().setActive(fileId);
    if (at.line === undefined && !at.heading) return;
    const rev = (get().scrollTarget?.rev ?? 0) + 1;
    set({ scrollTarget: { kind: "source", fileId, ...at, rev } });
  },

  setSidebarSection(key, open) {
    set((s) => ({ sidebarSections: { ...s.sidebarSections, [key]: open } }));
    persistUI(get());
  },

  setSidebarTreeCollapsed(path, collapsed) {
    set((s) => ({
      sidebarTreeCollapsed: { ...s.sidebarTreeCollapsed, [path]: collapsed },
    }));
    persistUI(get());
  },

  setSidebarCollapseState(sections, tree) {
    set({ sidebarSections: sections, sidebarTreeCollapsed: tree });
    persistUI(get());
  },

  revealActiveInSidebar() {
    const s = get();
    const file = s.activeFileId ? s.files[s.activeFileId] : null;
    if (!file) return;
    const nextSections = { ...s.sidebarSections };
    const nextCollapsed = { ...s.sidebarTreeCollapsed };
    if (file.folderId) {
      // Open the owning folder section.
      nextSections[`folder:${file.folderId}`] = true;
    } else {
      // Loose drop — open the orphans section.
      nextSections["orphans"] = true;
    }
    // Expand every parent dir of the file path so its row is reachable.
    const parts = file.path.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) {
      nextCollapsed[parts.slice(0, i).join("/")] = false;
    }
    set({
      sidebarSections: nextSections,
      sidebarTreeCollapsed: nextCollapsed,
      revealRequest: s.revealRequest + 1,
    });
    persistUI(get());
  },

  setViewMode(mode) {
    const id = get().activeFileId;
    if (id) get().setFileViews({ [id]: mode });
  },

  setFileViews(patch) {
    const changed = Object.fromEntries(Object.entries(patch).filter(([id, view]) => viewOfFile(get(), id) !== view));
    if (Object.keys(changed).length === 0) return;
    set((s) => ({ fileViews: withViews(s.fileViews, changed) }));
    persistViews(changed);
  },

  async removeFolder(folderId) {
    const state = get();
    const { [folderId]: _, ...folders } = state.folders;
    const deadIds = new Set(
      Object.values(state.files)
        .filter((f) => f.folderId === folderId)
        .map((f) => f.id)
    );
    const files = Object.fromEntries(
      Object.entries(state.files).filter(([id]) => !deadIds.has(id))
    );
    const openTabs = state.openTabs.filter((id) => !deadIds.has(id));
    const recentIds = state.recentIds.filter((id) => !deadIds.has(id));
    const activeFileId =
      state.activeFileId && deadIds.has(state.activeFileId)
        ? openTabs[0] ?? null
        : state.activeFileId;
    set({ folders, files, openTabs, recentIds, activeFileId });
    await hostStorage.set(KEYS.folders, folders);
    await hostStorage.set(KEYS.files, files);
    await hostStorage.set(KEYS.tabs, openTabs);
    await hostStorage.set(KEYS.recent, recentIds);
    await hostStorage.set(KEYS.active, activeFileId);
  },

  async removeFile(fileId) {
    const state = get();
    const { [fileId]: _, ...files } = state.files;
    const openTabs = state.openTabs.filter((x) => x !== fileId);
    const recentIds = state.recentIds.filter((x) => x !== fileId);
    const activeFileId =
      state.activeFileId === fileId ? openTabs[0] ?? null : state.activeFileId;
    set({ files, openTabs, recentIds, activeFileId });
    await hostStorage.set(KEYS.files, files);
    await hostStorage.set(KEYS.tabs, openTabs);
    await hostStorage.set(KEYS.recent, recentIds);
    await hostStorage.set(KEYS.active, activeFileId);
  },

  async clearAll() {
    set({
      files: {},
      folders: {},
      recentIds: [],
      openTabs: [],
      activeFileId: null,
      fileViews: {},
    });
    await Promise.all([
      hostStorage.set(KEYS.views, {}),
      hostStorage.set(KEYS.files, {}),
      hostStorage.set(KEYS.folders, {}),
      hostStorage.set(KEYS.recent, []),
      hostStorage.set(KEYS.tabs, []),
      hostStorage.set(KEYS.active, null),
    ]);
  },

  async closeAllTabs() {
    set({ openTabs: [], activeFileId: null });
    await hostStorage.set(KEYS.tabs, []);
    await hostStorage.set(KEYS.active, null);
  },

  async clearRecent() {
    set({ recentIds: [] });
    await hostStorage.set(KEYS.recent, []);
  },

  async clearDropped() {
    const state = get();
    const orphanIds = new Set(
      Object.values(state.files)
        .filter((f) => !f.folderId)
        .map((f) => f.id)
    );
    if (orphanIds.size === 0) return;
    const files = Object.fromEntries(
      Object.entries(state.files).filter(([id]) => !orphanIds.has(id))
    );
    const recentIds = state.recentIds.filter((id) => !orphanIds.has(id));
    const openTabs = state.openTabs.filter((id) => !orphanIds.has(id));
    const activeFileId = state.activeFileId && orphanIds.has(state.activeFileId)
      ? openTabs[0] ?? null
      : state.activeFileId;
    set({ files, recentIds, activeFileId, openTabs });
    await hostStorage.set(KEYS.files, files);
    await hostStorage.set(KEYS.recent, recentIds);
    await hostStorage.set(KEYS.tabs, openTabs);
    if (activeFileId !== state.activeFileId) {
      await hostStorage.set(KEYS.active, activeFileId);
    }
  },
}));

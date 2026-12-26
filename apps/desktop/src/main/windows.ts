import { app, BrowserWindow, nativeTheme, screen, type WebContents } from "electron";
import { join } from "node:path";
import type { CliResponse, FileChange, FolderSnapshot, Project, WindowEvent, WindowRequest } from "../shared/contract";
import type { WindowAction } from "../shared/menuCommands";
import { EVENT_CHANNEL, HEADLESS_ARG } from "./channels";
import { FolderWatcher } from "./folderWatcher";
import { guardNavigation } from "./navigation";
import { log } from "./log";
import { PageLoad } from "./pageLoad";
import { guardPageClipboard, headless, recordContextMenus, setFullScreen, toggleDevTools } from "./screen";
import type { AppState } from "./state";
import { WindowRequests } from "./windowRequests";
import { reopenShown } from "./tabGroups";
import { changeZoom, prepareZoom, type ZoomChange } from "./zoom";

const DEFAULT_SIZE = { width: 1280, height: 860 };
const START_SIZE = { width: 900, height: 640 };
const MIN_SIZE = { minWidth: 480, minHeight: 320 };

/** One open window. `projectId` is null for the start window. */
export class AppWindow {
  readonly watchers = new Map<string, FolderWatcher>();
  readonly page: PageLoad;
  /** The project was removed; whatever the closing page still wants to save is moot. */
  projectRemoved = false;
  /** Events wait here until the page has booted and is listening. */
  private queue: WindowEvent[] = [];
  private booted = false;
  private listening = false;
  /** Questions the page is asked; see `request`. */
  readonly requests = new WindowRequests((event) => this.send(event));

  constructor(
    readonly browser: BrowserWindow,
    readonly projectId: string | null,
    /** Zoom is kept per project or shared, so the manager decides (zoom.ts). */
    private readonly zoom: (change: ZoomChange) => void,
  ) {
    this.page = new PageLoad(browser);
    browser.once("closed", () => this.requests.closed());
  }

  send(event: WindowEvent): void {
    if (this.browser.isDestroyed()) return;
    if (!this.answering) return void this.queue.push(event);
    this.browser.webContents.send(EVENT_CHANNEL, event);
    if (event.type === "request") this.requests.delivered(event.id);
  }

  /** Asks the page and waits for its answer. A page that is still loading is
   *  asked once it listens. */
  request(request: WindowRequest): Promise<CliResponse> {
    return this.requests.ask(request);
  }

  /** The page runs and answers events. */
  get answering(): boolean {
    return this.booted && this.listening;
  }

  act(action: WindowAction): void {
    const { browser } = this;
    const contents = browser.webContents;
    switch (action) {
      case "close":
        return browser.close();
      case "reload":
        return this.page.load();
      case "zoom-in":
        return this.zoom("in");
      case "zoom-out":
        return this.zoom("out");
      case "zoom-reset":
        return this.zoom("reset");
      case "full-screen":
        return setFullScreen(browser);
      case "dev-tools":
        return toggleDevTools(contents);
    }
  }

  markBooted(): void {
    this.booted = true;
    this.drain();
  }

  markListening(): void {
    this.listening = true;
    this.drain();
  }

  /** The page is loading again, so it has no listener right now. */
  resetPage(): void {
    this.booted = false;
    this.listening = false;
    this.requests.pageGone();
  }

  private drain(): void {
    if (!this.booted || !this.listening) return;
    for (const event of this.queue.splice(0)) this.send(event);
  }

  async snapshots(project: Project): Promise<FolderSnapshot[]> {
    await Promise.all([...this.watchers.values()].map((w) => w.ready));
    return project.folders.flatMap((f) => this.watchers.get(f.id)?.snapshot() ?? []);
  }
}

export class WindowManager {
  /** Holding the windows here is what keeps them alive. */
  private readonly byProject = new Map<string, AppWindow>();
  private start: AppWindow | null = null;
  private quitting = false;
  /** Told of every change on disk in an open project (the search panel's All projects). */
  readonly fileListeners = new Set<(projectId: string, changes: FileChange[]) => void>();

  constructor(private readonly state: AppState) {}

  /** From now on, closing windows no longer means "don't reopen this project". */
  beginQuit(): void {
    this.quitting = true;
  }

  all(): AppWindow[] {
    return [...this.byProject.values(), ...(this.start ? [this.start] : [])];
  }

  forProject(id: string): AppWindow | undefined {
    return this.byProject.get(id);
  }

  forContents(contents: WebContents): AppWindow | undefined {
    return this.all().find((w) => !w.browser.isDestroyed() && w.browser.webContents === contents);
  }

  focused(): AppWindow | undefined {
    const focused = BrowserWindow.getFocusedWindow();
    return focused ? this.forContents(focused.webContents) : undefined;
  }

  isOpen(id: string): boolean {
    return this.byProject.has(id);
  }

  openProject(project: Project, opts: { raise: boolean }): AppWindow {
    const existing = this.byProject.get(project.id);
    if (existing) {
      if (opts.raise) {
        this.used(project);
        raise(existing.browser);
      }
      return existing;
    }
    const session = this.state.session(project.id);
    // Opening the project opens its group again; a reload of the page does not.
    reopenShown(session.value);
    session.save();
    const win = this.create(project.id, visibleBounds(session.value.bounds) ?? DEFAULT_SIZE, opts.raise);
    this.byProject.set(project.id, win);
    this.syncWatchers(win, project);
    this.updateTitle(project);

    const { browser } = win;
    const saveBounds = (): void => {
      if (win.projectRemoved || browser.isDestroyed() || browser.isMinimized() || browser.isFullScreen()) return;
      session.value.bounds = browser.getNormalBounds();
      session.save();
    };
    browser.on("resize", saveBounds);
    browser.on("move", saveBounds);
    browser.on("focus", () => {
      this.used(project);
      for (const w of win.watchers.values()) void w.recheck();
    });
    browser.on("closed", () => {
      for (const w of win.watchers.values()) w.close();
      this.byProject.delete(project.id);
      if (this.quitting) return;
      this.state.setOpenIds([...this.byProject.keys()]);
      this.projectsChanged();
    });

    this.used(project);
    this.state.setOpenIds([...this.byProject.keys()]);
    this.projectsChanged();
    this.closeStart();
    return win;
  }

  /** Lists of projects show the last used one first. */
  private used(project: Project): void {
    if (this.state.project(project.id)) this.state.updateProject(project, { lastOpenedAt: Date.now() });
  }

  /** Windows that show a list of projects read it again. */
  projectsChanged(): void {
    this.broadcast({ type: "projects-changed" });
  }

  /** Runs a command in the window the user is in, or in the start window. */
  runCommand(id: string): void {
    if (!this.focused() && !this.start) this.openStart({ raise: true });
    (this.focused() ?? this.start)?.send({ type: "run-command", id });
  }

  openStart(opts: { raise: boolean }): void {
    if (this.start) {
      if (opts.raise) raise(this.start.browser);
      return;
    }
    const win = this.create(null, START_SIZE, opts.raise);
    this.start = win;
    win.browser.setTitle("Filemark");
    win.browser.on("closed", () => {
      this.start = null;
    });
  }

  private closeStart(): void {
    this.start?.browser.close();
  }

  closeProject(id: string): boolean {
    const win = this.byProject.get(id);
    win?.browser.close();
    return win !== undefined;
  }

  /** Closes the window of a project that is about to be forgotten. */
  retireProject(id: string): void {
    const win = this.byProject.get(id);
    if (!win) return;
    win.projectRemoved = true;
    win.browser.close();
  }

  /** After folders or the name changed. */
  async projectChanged(project: Project): Promise<void> {
    this.updateTitle(project);
    const win = this.byProject.get(project.id);
    if (!win) return;
    this.syncWatchers(win, project);
    win.send({ type: "project-changed", project, folders: await win.snapshots(project) });
  }

  updateTitle(project: Project): void {
    const active = this.state.session(project.id).value.active;
    const file = active?.relPath.split("/").pop();
    this.byProject.get(project.id)?.browser.setTitle(file ? `${project.name} — ${file}` : project.name);
  }

  broadcast(event: WindowEvent, except?: AppWindow): void {
    for (const win of this.all()) if (win !== except) win.send(event);
  }

  private syncWatchers(win: AppWindow, project: Project): void {
    for (const [id, watcher] of win.watchers) {
      if (project.folders.some((f) => f.id === id)) continue;
      watcher.close();
      win.watchers.delete(id);
    }
    for (const folder of project.folders) {
      if (win.watchers.has(folder.id)) continue;
      const watcher: FolderWatcher = new FolderWatcher(folder, (changes: FileChange[]) => {
        // Only the folder that changed is sent, not the whole project.
        win.send({ type: "files-changed", changes, folders: [watcher.snapshot()] });
        if (changes.length) for (const listen of this.fileListeners) listen(project.id, changes);
      });
      win.watchers.set(folder.id, watcher);
    }
  }

  private create(projectId: string | null, bounds: Partial<Electron.Rectangle>, raised: boolean): AppWindow {
    const browser = new BrowserWindow({
      ...bounds,
      ...MIN_SIZE,
      show: false,
      // The page draws its own top bar, 44 px high, with room for the buttons.
      titleBarStyle: "hiddenInset",
      trafficLightPosition: { x: 14, y: 14 },
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#0a0a0a" : "#ffffff",
      webPreferences: {
        preload: join(__dirname, "../preload/index.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
        // Draws without a window on screen, so screenshots still work.
        offscreen: headless,
        // Hidden: the preload replaces the page's dialogs (see answerPageDialogs),
        // and any frame it can't reach gets none at all.
        disableDialogs: headless,
        // Hidden: no spelling or correction bubbles, which are windows of their own.
        spellcheck: !headless,
        additionalArguments: headless ? [HEADLESS_ARG] : [],
      },
    });
    const win: AppWindow = new AppWindow(browser, projectId, (change) => changeZoom(this.state, this.all(), win, change));
    const contents = browser.webContents;
    prepareZoom(this.state, win);

    browser.once("ready-to-show", () => {
      if (raised) raise(browser);
      else if (!headless) browser.showInactive();
    });
    // The title is the project's, not the page's.
    browser.on("page-title-updated", (event) => event.preventDefault());
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) win.resetPage();
    });
    // A page may not keep its window from closing.
    contents.on("will-prevent-unload", (event) => event.preventDefault());
    contents.on("console-message", (details) => {
      if (details.level === "error") log("error", `page: ${details.message}`);
    });
    guardNavigation(contents, () => (projectId ? this.state.project(projectId) : undefined));
    guardPageClipboard(contents);
    recordContextMenus(contents);
    win.page.load();
    return win;
  }
}

function raise(browser: BrowserWindow): void {
  if (headless) return;
  if (browser.isMinimized()) browser.restore();
  browser.show();
  browser.focus();
  app.focus({ steal: true });
}

/** The strip at the top of a window that the user can drag it by. */
const GRAB = { width: 100, height: 40 };
/** macOS puts a window a few pixels above the work area without hiding its top. */
const ABOVE_SCREEN_PX = 10;

/** Saved bounds, unless the screen they were on is gone and nothing of the
 *  window is left to drag it back by. */
function visibleBounds(bounds: Electron.Rectangle | null): Electron.Rectangle | null {
  if (!bounds) return null;
  const { workArea } = screen.getDisplayMatching(bounds);
  const overlapX = Math.min(bounds.x + bounds.width, workArea.x + workArea.width) - Math.max(bounds.x, workArea.x);
  const titleVisible = bounds.y >= workArea.y - ABOVE_SCREEN_PX && bounds.y < workArea.y + workArea.height - GRAB.height;
  return overlapX > GRAB.width && titleVisible ? bounds : null;
}

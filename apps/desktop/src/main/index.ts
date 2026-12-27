// First: a test build stops here unless it has a test home.
import "./testGuard";
import { app, session } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:net";
import { BACKGROUND_FLAG, JOURNAL_DIR, LOG_NAME, NO_WINDOWS_FLAG, SOCKET_NAME, stateHome } from "../shared/paths";
import { MOVED_KEY } from "../shared/shelfKeys";
import { answerWaitingAtQuit, startCliServer } from "./cliServer";
import { Commands, openPath } from "./commands";
import { UserError } from "./errors";
import { clearUndone, foldIn } from "./edit/actions";
import { settle, useJournal } from "./edit/journal";
import { registerIpc } from "./ipc";
import { log, setLogPath } from "./log";
import { buildMenu } from "./menu";
import { startReview } from "./review";
import { closeDeletedTabs } from "./deletedTabs";
import { registerScheme, serveRenderer } from "./rendererProtocol";
import { answerPageDialogs, headless, hideAppIfHeadless, showError, showInDock, showNotice } from "./screen";
import { guardScreen } from "./screenGuard";
import { stateNotes } from "./stateFile";
import { AppState } from "./state";
import { WindowManager } from "./windows";

const home = stateHome(process.env, homedir());

process.on("uncaughtException", (err) => log("error", "Unexpected error", err));
process.on("unhandledRejection", (err) => log("error", "Unexpected error", err));

app.setName("Filemark");
// Browser caches go in their own folder, away from Filemark's own files. The
// single-copy lock lives there too, so each state folder has one running app.
app.setPath("userData", join(home, "browser"));
registerScheme();
hideAppIfHeadless();
answerPageDialogs();

if (!app.requestSingleInstanceLock()) app.quit();
else run();

function run(): void {
  const inBackground = process.argv.includes(BACKGROUND_FLAG);
  /** Started only to draw something for a command: no window until someone wants one. */
  let unseen = process.argv.includes(NO_WINDOWS_FLAG);
  /** Folders dropped on the dock icon before the app was ready. */
  const early: string[] = [];
  let openFromSystem = (path: string): void => void early.push(path);

  app.on("open-file", (event, path) => {
    event.preventDefault();
    openFromSystem(path);
  });

  void app.whenReady().then(async () => {
    const state = new AppState(home);
    setLogPath(join(home, LOG_NAME));
    // A first line, so the log file is there to look at even when all goes well.
    log("info", `Filemark ${app.getVersion()} started (pid ${process.pid})`);
    // Before any window: a hidden app quits if one of its windows shows.
    guardScreen();
    // Before any change on disk: a save, move or copy cut off last time is settled first.
    await settleCutOff(home);
    if (state.isNew) {
      state.shelf(null).value[MOVED_KEY] = true;
      state.shelf(null).save();
    }
    // Before any window: moves 0.1.1's settings into settings.jsonc once, and watches the file.
    const settings = state.settings.status();
    if (!settings.ok) log("warn", `${settings.path} can't be read; the settings it last had are in use until it is fixed`, JSON.stringify(settings.errors));
    const windows = new WindowManager(state);
    const commands = new Commands(state, windows);
    commands.github.clean();
    windows.onOpened = (project) => commands.github.opened(project);
    const review = startReview(commands);
    const stopClosingDeleted = closeDeletedTabs(commands);

    // An earlier build could list a file twice: by itself and in a whole folder added later.
    for (const project of state.projects) await foldIn(commands, project).catch((err: unknown) => log("error", `Files of ${project.name} listed twice could not be put together`, err));

    const attempt = (work: () => Promise<void>): void => {
      work().catch((err: unknown) => {
        if (!(err instanceof UserError)) log("error", "Action failed", err);
        showError("Filemark", err instanceof Error ? err.message : String(err));
      });
    };

    serveRenderer();
    allowOnlyHarmlessPermissions();
    registerIpc(state, windows, commands, review);
    state.onProjectsChanged = () => {
      buildMenu(state, windows);
      windows.projectsChanged();
      // A folder that is new in a project has to be looked at too.
      for (const project of state.projects) if (windows.isOpen(project.id)) review.opened(project);
    };
    state.onProjectsChanged();

    const showSomething = (raise: boolean): void => {
      for (const id of state.openIds) windows.openProject(state.project(id)!, { raise });
      if (windows.all().length === 0) windows.openStart({ raise });
    };
    /** From here on it is like any other start: the projects that were open come back. */
    const wake = (raise: boolean): void => {
      if (!unseen) return;
      unseen = false;
      showInDock(true);
      showSomething(raise);
    };
    if (early.length > 0 && unseen) {
      unseen = false;
      showInDock(true);
    }
    if (unseen) endWhenDrawn(windows, () => unseen);
    else if (early.length === 0) showSomething(!inBackground);
    else for (const id of state.openIds) windows.openProject(state.project(id)!, { raise: false });
    // After the windows, so the files they read are in it too.
    if (stateNotes.length) showNotice("Some saved Filemark data could not be read", stateNotes.join("\n\n"));
    openFromSystem = (path) => {
      wake(false);
      attempt(() => openPath(commands, path, true));
    };
    early.splice(0).forEach(openFromSystem);

    let server: Server | null = null;
    try {
      server = await startCliServer(join(home, SOCKET_NAME), commands, ({ wakes }) => {
        if (wakes) wake(false);
      });
    } catch (err) {
      log("error", "The filemark command can't reach the app", err);
      showError("Filemark", `The filemark command won't work until this is fixed:\n${String(err)}`);
    }

    app.on("activate", (_event, hasVisibleWindows) => {
      if (unseen) wake(true);
      else if (!hasVisibleWindows && windows.all().length === 0) windows.openStart({ raise: true });
    });
    app.on("second-instance", (_event, argv) => {
      if (argv.includes(BACKGROUND_FLAG)) return;
      if (unseen) wake(true);
      else showSomething(true);
    });
    app.on("before-quit", () => windows.beginQuit());
    app.on("will-quit", () => {
      answerWaitingAtQuit();
      server?.close();
      commands.github.close();
      review.close();
      stopClosingDeleted();
      state.flush();
      state.close();
    });
  }).catch((err: unknown) => {
    log("error", "Filemark could not start", err);
    showError("Filemark could not start", err instanceof Error ? err.message : String(err));
    app.exit(1);
  });

  // Like other Mac apps, stay in the dock with no window open.
  app.on("window-all-closed", () => {});
}

/** The command that started it may ask this long after the start, and another this long after its answer. */
const FIRST_ASK_MS = 60_000;
const NEXT_ASK_MS = 3000;

/** An app started without windows ends when nothing is left to draw. */
function endWhenDrawn(windows: WindowManager, unseen: () => boolean): void {
  showInDock(false);
  let timer: NodeJS.Timeout | undefined;
  const endIn = (ms: number): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!unseen()) return;
      if (windows.isDrawing) return endIn(ms);
      app.quit();
    }, ms);
  };
  windows.onDrawn = () => endIn(NEXT_ASK_MS);
  endIn(FIRST_ASK_MS);
}

function allowOnlyHarmlessPermissions(): void {
  // Hidden (tests): no permission at all. The clipboard is recorded by
  // screen.ts instead, and a page's full screen (a mind map, a video) would
  // put the window on the Mac's screen.
  const allowed = new Set(headless ? [] : ["clipboard-sanitized-write", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, done) => done(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
}

/** A save cut off by a crash leaves its old text in the app's home; the user is told where. */
async function settleCutOff(home: string): Promise<void> {
  const dir = join(home, JOURNAL_DIR);
  useJournal(dir);
  try {
    for (const left of await settle(dir)) {
      log("warn", `A save of ${left.path} was cut off; its text before the save is in ${left.backup}`);
      showNotice("Filemark", `Saving ${left.path} was cut off last time, so the file may be incomplete. Its text from before that save is kept in ${left.backup}.`);
    }
  } catch (err) {
    log("error", "Settling cut-off file changes failed", err);
  }
  await clearUndone(home).catch((err: unknown) => log("error", "Moving undone files to the Trash failed", err));
}

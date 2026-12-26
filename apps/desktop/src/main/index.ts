// First: a test build stops here unless it has a test home.
import "./testGuard";
import { app, session } from "electron";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:net";
import { BACKGROUND_FLAG, LOG_NAME, SOCKET_NAME, stateHome } from "../shared/paths";
import { MOVED_KEY } from "../shared/shelfKeys";
import { startCliServer } from "./cliServer";
import { Commands, openPath } from "./commands";
import { UserError } from "./errors";
import { registerIpc } from "./ipc";
import { log, setLogPath } from "./log";
import { buildMenu } from "./menu";
import { registerScheme, serveRenderer } from "./rendererProtocol";
import { answerPageDialogs, headless, hideAppIfHeadless, showError, showNotice } from "./screen";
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
    if (state.isNew) {
      state.shelf(null).value[MOVED_KEY] = true;
      state.shelf(null).save();
    }
    const windows = new WindowManager(state);
    const commands = new Commands(state, windows);

    const attempt = (work: () => Promise<void>): void => {
      work().catch((err: unknown) => {
        if (!(err instanceof UserError)) log("error", "Action failed", err);
        showError("Filemark", err instanceof Error ? err.message : String(err));
      });
    };

    serveRenderer();
    allowOnlyHarmlessPermissions();
    registerIpc(state, windows, commands);
    state.onProjectsChanged = () => {
      buildMenu(state, windows);
      windows.projectsChanged();
    };
    state.onProjectsChanged();

    const showSomething = (raise: boolean): void => {
      for (const id of state.openIds) windows.openProject(state.project(id)!, { raise });
      if (windows.all().length === 0) windows.openStart({ raise });
    };
    if (early.length === 0) showSomething(!inBackground);
    else for (const id of state.openIds) windows.openProject(state.project(id)!, { raise: false });
    // After the windows, so the files they read are in it too.
    if (stateNotes.length) showNotice("Some saved Filemark data could not be read", stateNotes.join("\n\n"));
    openFromSystem = (path) => attempt(() => openPath(commands, path, true));
    early.splice(0).forEach(openFromSystem);

    let server: Server | null = null;
    try {
      server = await startCliServer(join(home, SOCKET_NAME), commands);
    } catch (err) {
      log("error", "The filemark command can't reach the app", err);
      showError("Filemark", `The filemark command won't work until this is fixed:\n${String(err)}`);
    }

    app.on("activate", (_event, hasVisibleWindows) => {
      if (!hasVisibleWindows && windows.all().length === 0) windows.openStart({ raise: true });
    });
    app.on("second-instance", (_event, argv) => {
      if (!argv.includes(BACKGROUND_FLAG)) showSomething(true);
    });
    app.on("before-quit", () => windows.beginQuit());
    app.on("will-quit", () => {
      server?.close();
      state.flush();
    });
  }).catch((err: unknown) => {
    log("error", "Filemark could not start", err);
    showError("Filemark could not start", err instanceof Error ? err.message : String(err));
    app.exit(1);
  });

  // Like other Mac apps, stay in the dock with no window open.
  app.on("window-all-closed", () => {});
}

function allowOnlyHarmlessPermissions(): void {
  // Hidden (tests): no permission at all. The clipboard is recorded by
  // screen.ts instead, and a page's full screen (a mind map, a video) would
  // put the window on the Mac's screen.
  const allowed = new Set(headless ? [] : ["clipboard-sanitized-write", "fullscreen"]);
  session.defaultSession.setPermissionRequestHandler((_contents, permission, done) => done(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_contents, permission) => allowed.has(permission));
}

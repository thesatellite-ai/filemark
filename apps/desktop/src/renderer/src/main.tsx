import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ThemeProvider } from "@filemark/core";
import { setHost } from "@/app/host";
import { useSettings } from "@/app/settings";
import { Shell } from "@/app/shell/Shell";
import { useLibrary } from "@/app/store";
import "@filemark/mdx/styles.css";
import "./styles.css";
import "../../../../../examples/themes/neon.css";
import "../../../../../examples/themes/solarized.css";
import "katex/dist/katex.min.css";
import type { WindowEvent } from "../../shared/contract";
import { bridge } from "./bridge";
import { rememberClosedTabs } from "./closedTabs";
import { keepPanesFilled, keepSideViews, openBeside } from "./split";
import { trackTabUse } from "./TabSwitcher";
import { watchUnread } from "./unread";
import { commandById, runCommand } from "./commands";
import { groupsChanged } from "./groups";
import { createHost, settingChanged } from "./host";
import { listenForKeys, loadKeyLabels } from "./keys";
import { applySnapshots, collapseNewFolders, fileId, keepSessionSaved, prepareLibrary } from "./library";
import { keepButtonTitles } from "./helpTips";
import { tellWhatIsNew } from "./whatsNew";
import { handleLinks } from "./links";
import { jumpOnItsWay } from "./jumps";
import { filesChanged, searchResults } from "./find/panel";
import { Overlays } from "./Overlays";
import { Notice } from "./Notice";
import { StartWindow } from "./StartWindow";
import { keepTasksIndexed } from "./projectTasks";
import { answerRequest } from "./requests";
import { useWindow } from "./windowState";
import { startReading } from "./reading";

function onEvent(event: WindowEvent): void {
  const library = useLibrary.getState();
  switch (event.type) {
    case "files-changed":
      applySnapshots(event.folders, { all: false, changes: event.changes });
      filesChanged(event.changes);
      break;
    case "search-results":
      searchResults(event.batch);
      break;
    case "project-changed":
      useWindow.setState({ project: event.project });
      applySnapshots(event.folders, { all: true });
      break;
    case "open-file": {
      const { beside, ...target } = event.target;
      if (target.line !== undefined || target.heading !== undefined) jumpOnItsWay();
      if (beside) void openBeside(fileId(event.file), target, event.file);
      else void library.openLocation(fileId(event.file), target);
      break;
    }
    case "close-tab":
      void library.closeTab(fileId(event.file));
      break;
    case "run-command": {
      const command = commandById(event.id);
      if (command) runCommand(command);
      break;
    }
    case "projects-changed":
      useWindow.setState((s) => ({ projectsRev: s.projectsRev + 1 }));
      break;
    case "groups-changed":
      groupsChanged(event.session, event.switched);
      break;
    case "settings-changed":
      if (event.key === "theme") void library.hydrateTheme();
      else settingChanged(event.key);
      break;
    case "request":
      void answerRequest(event.id, event.request);
      break;
  }
}

function Root() {
  const theme = useLibrary((s) => s.theme);
  const setTheme = useLibrary((s) => s.setTheme);
  const inProject = useWindow((s) => s.project !== null);
  return (
    <ThemeProvider value={theme} onChange={(t) => void setTheme(t)}>
      {inProject ? <Shell /> : <StartWindow />}
      <Overlays />
      <Notice />
    </ThemeProvider>
  );
}

async function start(): Promise<void> {
  const { project, folders, session, version } = await bridge.boot();
  setHost(createHost(version, project !== null));
  useWindow.setState({ project });

  // Settings first: they decide which formats the library shows.
  await useSettings.getState().hydrate();
  if (project) {
    await prepareLibrary(folders, session);
    await useLibrary.getState().hydrate({ guardRestore: true });
    collapseNewFolders(useLibrary.getState().files);
    keepSessionSaved();
    rememberClosedTabs();
    keepPanesFilled();
    keepSideViews();
    trackTabUse();
    void watchUnread();
    keepTasksIndexed();
    startReading();
    useSettings.subscribe((now, before) => {
      if (now.settings.formats !== before.settings.formats) applySnapshots([], { all: false });
    });
  } else {
    await useLibrary.getState().hydrateTheme();
  }
  handleLinks();
  await loadKeyLabels();
  listenForKeys();
  keepButtonTitles();
  void tellWhatIsNew(version);
  // Events wait in the main process until someone listens.
  bridge.onEvent(onEvent);
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}

start().catch((err: unknown) => {
  console.error("Filemark could not start", err);
  document.body.textContent = `Filemark could not start. ${err instanceof Error ? err.message : String(err)}`;
});

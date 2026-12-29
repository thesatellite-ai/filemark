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
import { rememberClosedTabs, tellOpenFiles } from "./closedTabs";
import { keepPanesFilled, fillOtherViews, openBeside } from "./split";
import { trackTabUse } from "./TabSwitcher";
import { watchUnread } from "./unread";
import { commandById, runCommand } from "./commands";
import { GithubJobs } from "./github/GithubJobs";
import { listenForPastedLinks } from "./github/links";
import { loadGithub, useGithub } from "./github/state";
import { groupsChanged } from "./groups";
import { createHost, settingChanged } from "./host";
import { listenForKeys, loadKeyLabels } from "./keys";
import { applySnapshots, collapseNewFolders, fileId, keepSessionSaved, prepareLibrary } from "./library";
import { keepButtonTitles } from "./helpTips";
import { tellWhatIsNew } from "./whatsNew";
import { saveImagesHere } from "./images";
import { handleLinks } from "./links";
import { jumpOnItsWay } from "./jumps";
import { filesChanged, searchResults } from "./find/panel";
import { Overlays } from "./Overlays";
import { TrashQuestion } from "./tree/TrashQuestion";
import { LinkUpdateQuestion } from "./linkUpdate";
import { Notice } from "./Notice";
import { editorFilesChanged, editorSettingsFileChanged, startEditor } from "./editor";
import { filesEdited } from "./follow";
import { filesDeleted } from "./deletedTabs";
import { SaveQuestion } from "./editor/SaveQuestion";
import { StartWindow } from "./StartWindow";
import { keepTasksIndexed } from "./projectTasks";
import { answerRequest } from "./requests";
import { useWindow } from "./windowState";
import { startReading } from "./reading";
import { setSystemKeys } from "./groupKeys";
import { countNeeds, needsChanged } from "./review/needs";
import { reviewChanged } from "./review/state";
import { loadSettingsFile, settingsFileChanged } from "./settingsFile";

function onEvent(event: WindowEvent): void {
  const library = useLibrary.getState();
  switch (event.type) {
    case "files-changed":
      applySnapshots(event.folders, { all: false, changes: event.changes });
      filesChanged(event.changes);
      editorFilesChanged(event.changes);
      filesDeleted(event.changes);
      break;
    case "files-edited":
      filesEdited(event.result);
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
    case "settings-file":
      settingsFileChanged(event.check);
      editorSettingsFileChanged();
      break;
    case "github":
      useGithub.setState(event.state);
      break;
    case "message":
      useWindow.getState().notify(event.text);
      break;
    case "review-changed":
      reviewChanged();
      break;
    case "needs-changed":
      needsChanged(event.count);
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
      {inProject && <TrashQuestion />}
      {inProject && <LinkUpdateQuestion />}
      {inProject && <SaveQuestion />}
      {inProject && <GithubJobs />}
      <Notice />
    </ThemeProvider>
  );
}

async function start(): Promise<void> {
  const { project, folders, session, version, systemKeys } = await bridge.boot();
  setSystemKeys(systemKeys);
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
    tellOpenFiles();
    keepPanesFilled();
    fillOtherViews();
    trackTabUse();
    void watchUnread();
    keepTasksIndexed();
    startReading();
    await startEditor();
    useSettings.subscribe((now, before) => {
      if (now.settings.formats !== before.settings.formats) applySnapshots([], { all: false });
    });
  } else {
    await useLibrary.getState().hydrateTheme();
  }
  handleLinks();
  saveImagesHere();
  await loadKeyLabels();
  listenForKeys();
  keepButtonTitles();
  void tellWhatIsNew(version);
  void countNeeds();
  await loadSettingsFile();
  // Events wait in the main process until someone listens.
  bridge.onEvent(onEvent);
  listenForPastedLinks();
  if (project) void loadGithub();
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

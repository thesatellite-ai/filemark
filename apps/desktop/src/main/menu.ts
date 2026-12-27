import { Menu, type MenuItemConstructorOptions } from "electron";
import { MENU_COMMANDS as C, type MenuCommand, type WindowAction } from "../shared/menuCommands";
import { NO_FOLDERS } from "../shared/noFolders";
import { editMenu, systemItem, windowMenu } from "./screen";
import type { AppState } from "./state";
import type { WindowManager } from "./windows";

/** Rebuilt when the list of projects changes. */
export function buildMenu(state: AppState, windows: WindowManager): void {
  const projects = [...state.projects]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map<MenuItemConstructorOptions>((p) => ({
      label: p.name,
      sublabel: p.folders.map((f) => f.path).join("  ·  ") || NO_FOLDERS,
      click: () => windows.openProject(p, { raise: true }),
    }));

  const item = (command: MenuCommand, click: () => void): MenuItemConstructorOptions => ({
    id: command.id,
    label: titleCase(command.title),
    ...(command.codes[0] && { accelerator: accelerator(command.codes[0]) }),
    click,
  });
  /** Runs in the window, from the same list as its command palette. */
  const run = (command: MenuCommand) => item(command, () => windows.runCommand(command.id));
  /** Runs here, so it works even when the window's page is broken. */
  const act = (command: MenuCommand & { id: WindowAction }) => item(command, () => windows.focused()?.act(command.id));

  const separator: MenuItemConstructorOptions = { type: "separator" };

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        role: "appMenu",
        submenu: [
          systemItem("about", "About Filemark"),
          separator,
          run(C.settings),
          separator,
          systemItem("services", "Services"),
          separator,
          { role: "hide" },
          systemItem("hideOthers", "Hide Others", "Alt+Cmd+H"),
          systemItem("unhide", "Show All"),
          separator,
          { role: "quit" },
        ],
      },
      {
        label: "File",
        submenu: [
          run(C.newProject),
          run(C.openFolder),
          run(C.goToFile),
          run(C.switchProject),
          { label: "Open Project", submenu: projects.length ? projects : [{ label: "No projects yet", enabled: false }] },
          item(C.allProjects, () => windows.openStart({ raise: true })),
          separator,
          run(C.addFolder),
          run(C.addFromGithub),
          separator,
          run(C.exportImages),
          separator,
          run(C.reopenTab),
          run(C.back),
          run(C.forward),
          item(C.close, () => {
            const win = windows.focused();
            if (win?.answering) win.send({ type: "run-command", id: C.close.id });
            else win?.act("close");
          }),
          act({ ...C.closeWindow, id: "close" }),
        ],
      },
      editMenu(),
      {
        label: "View",
        submenu: [
          run(C.palette),
          separator,
          run(C.scrollTogether),
          separator,
          act(C.reload),
          run(C.rescan),
          separator,
          act(C.zoomReset),
          act(C.zoomIn),
          act(C.zoomOut),
          separator,
          systemItem("togglefullscreen", "Toggle Full Screen", "Ctrl+Cmd+F"),
          act(C.devTools),
        ],
      },
      windowMenu(),
      { role: "help", submenu: [run(C.help), run(C.guides), run(C.shortcuts), separator, run(C.website), run(C.issue)] },
    ]),
  );
}

const KEY_NAMES: Record<string, string> = { Comma: ",", Slash: "/", Equal: "=", Minus: "-", BracketLeft: "[", BracketRight: "]" };

/** "Mod+Shift+KeyP" -> "Cmd+Shift+P" */
function accelerator(code: string): string {
  return code
    .split("+")
    .map((part) => (part === "Mod" ? "Cmd" : (KEY_NAMES[part] ?? part.replace(/^(Key|Digit)/, ""))))
    .join("+");
}

/** Mac menus write Every Word With a Capital. */
const titleCase = (title: string): string =>
  title.replace(/\b[a-z]/g, (letter, at: number) => (/^(as|to|the|a|an)\b/.test(title.slice(at)) && at > 0 ? letter : letter.toUpperCase()));

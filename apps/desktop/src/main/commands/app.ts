import { app } from "electron";
import { join } from "node:path";
import { LOG_NAME } from "../../shared/paths";
import { UserError } from "../errors";
import type { CoreRequest } from "../../shared/requests/core";
import { showInFinder } from "../screen";
import type { AppWindow } from "../windows";
import type { CommandContext, Handlers } from "./handlers";

export type AppRequest = Extract<CoreRequest, { cmd: `window.${string}` | `app.${string}` }>;

/** What `window list` and `project show` say about a window. */
export function windowState(win: AppWindow) {
  const { browser } = win;
  if (browser.isDestroyed()) return null;
  return {
    focused: browser.isFocused(),
    visible: browser.isVisible(),
    fullScreen: browser.isFullScreen(),
    bounds: browser.getBounds(),
    zoom: Math.round(browser.webContents.getZoomFactor() * 100),
  };
}

/** Raises the window too, unless --background: these open something to look at. */
async function showPage(c: CommandContext, r: { project: string; background: boolean }, page: "help" | "settings", part?: string): Promise<unknown> {
  const project = c.find(r.project);
  await c.ask(project, { ask: "show", page, ...(part !== undefined && { part }) });
  if (!r.background) c.windows.openProject(project, { raise: true });
  return { project: project.name, page, part: part ?? null };
}

export const appHandlers: Handlers<AppRequest> = {
  "window.list": (_r, c) =>
    c.windows.all().flatMap((win) => {
      const state = windowState(win);
      if (!state) return [];
      const project = win.projectId ? c.state.project(win.projectId) : undefined;
      const active = project ? c.state.session(project.id).value.active : null;
      return [{ project: project?.name ?? null, projectId: project?.id ?? null, file: project && active ? c.pathOf(project, active) : null, ...state }];
    }),
  "window.reload"(r, c) {
    const project = c.find(r.project);
    c.windowOf(project).act("reload");
    return { project: project.name };
  },
  "window.devtools"(r, c) {
    const project = c.find(r.project);
    c.windowOf(project).act("dev-tools");
    return { project: project.name };
  },
  "window.projects"(r, c) {
    c.windows.openStart({ raise: !r.background });
    return { opened: true };
  },
  "window.help": (r, c) => showPage(c, r, "help", r.topic),
  "window.settings": (r, c) => showPage(c, r, "settings", r.section),
  "app.data-folder"(r, c) {
    if (r.show) showInFinder(c.state.home);
    return { path: c.state.home, log: join(c.state.home, LOG_NAME), shown: r.show };
  },
  /** The command started the app to ask this; there is nothing else to do. */
  "app.start"() {
    return { running: true };
  },
  async "app.quit"(_r, c) {
    // Unsaved text is asked about first, so the answer can say a Cancel kept it open.
    const kept = await c.windows.mayQuit();
    if (kept) {
      const project = kept.projectId ? c.state.project(kept.projectId) : undefined;
      throw new UserError("canceled", `Filemark stayed open: Cancel was pressed when ${project ? `the window of ${project.name}` : "a window"} asked to save its changes.`);
    }
    // After the answer is on its way.
    setImmediate(() => app.quit());
    return { quitting: true };
  },
};

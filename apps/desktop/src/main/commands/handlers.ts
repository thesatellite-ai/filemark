import type { FileAddress, FileEntry, Project, WindowRequest } from "../../shared/contract";
import type { AppState } from "../state";
import type { AppWindow, WindowManager } from "../windows";

/** A project as every command prints it. */
export interface ProjectDescription {
  id: string;
  name: string;
  open: boolean;
  folders: { path: string; label: string; missing: boolean; only?: string[] }[];
  lastOpenedAt: number | null;
}

/** What the handlers of every area share. */
export interface CommandContext {
  state: AppState;
  windows: WindowManager;
  /** By id, name or path. Throws a UserError when there is none, or several. */
  find(key: string): Project;
  /** The project and address of a file, looked for only in `within` when given.
   *  Throws a UserError when it is in none. */
  locate(path: string, within?: Project): { project: Project; address: FileAddress };
  pathOf(project: Project, file: FileAddress): string | null;
  /** False when it did not happen in time or the window is closed. */
  waitForSession(project: Project, done: () => boolean): Promise<boolean>;
  /** The project's window. Throws a UserError `not_open`, with the command
   *  that opens it, when it has none. Never opens one by itself. */
  windowOf(project: Project): AppWindow;
  /**
   * Asks the project's window and gives back its answer. Throws a UserError:
   * `not_open` (with the command that opens it) when the project has no window,
   * the window's own error, or `internal` when it closed, reloaded or took too
   * long. Never opens a window by itself.
   */
  ask(project: Project, request: WindowRequest): Promise<unknown>;
  /** The files Filemark shows in a project, with their full paths. */
  files(project: Project): Promise<{ entry: FileEntry; path: string }[]>;
  describe(project: Project): ProjectDescription;
}

/** One handler per command of an area. */
export type Handlers<R extends { cmd: string }> = {
  [K in R["cmd"]]: (request: Extract<R, { cmd: K }>, context: CommandContext) => unknown;
};

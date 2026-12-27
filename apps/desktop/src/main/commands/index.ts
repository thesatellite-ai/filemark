import { existsSync } from "node:fs";
import { join, sep } from "node:path";
import type { CliRequest, FileAddress, FileEntry, Project, WindowRequest } from "../../shared/contract";
import { NO_FOLDERS } from "../../shared/noFolders";
import { didYouMean } from "../../shared/nearest";
import { UserError } from "../errors";
import { resolveInFolder, walkFolder } from "../files";
import { log } from "../log";
import { foldersContaining, matchProject, projectsInside, realPath } from "../match";
import { unsavedList } from "../edit/actions";
import { showsAll } from "../edit/view";
import { settingsPath } from "../settingsFile";
import { isSettingsFile, SETTINGS_FILE_ADDRESS } from "../../shared/settingsAddress";
import type { AppState } from "../state";
import type { AppWindow, WindowManager } from "../windows";
import { appHandlers } from "./app";
import { contentHandlers } from "./content";
import { coreHandlers, isFolder, quote } from "./core";
import { filesHandlers } from "./files";
import { findHandlers } from "./find";
import { groupsHandlers } from "./groups";
import { linksHandlers } from "./links";
import { reviewHandlers } from "./review";
import { imagesHandlers } from "./images";
import { editHandlers } from "./edit";
import { githubHandlers } from "./github";
import { Github, type GithubOptions } from "../github";
import { uiHandlers } from "./ui";
import type { CommandContext, Handlers, ProjectDescription } from "./handlers";

export { addProject, addTo, dropOn, isFolder, openPath, projectWith, removeFolder, removeProject, renameProject } from "./core";

/** How long to wait for a window to confirm what it was asked to do. */
const SHOWN_TIMEOUT_MS = 8000;
const SHOWN_CHECK_MS = 25;

/** Everything the app can do, used by the CLI, the menu and the windows alike. */
/** Every folder of a project, for a list in a message. */
const foldersOf = (p: Project): string => (p.folders.length ? p.folders.map((f) => f.path).join(", ") : NO_FOLDERS);

export class Commands implements CommandContext {
  private readonly handlers: Handlers<CliRequest> = { ...coreHandlers, ...filesHandlers, ...appHandlers, ...groupsHandlers, ...contentHandlers, ...linksHandlers, ...findHandlers, ...editHandlers, ...imagesHandlers, ...githubHandlers, ...reviewHandlers, ...uiHandlers };
  readonly github: Github;

  constructor(
    readonly state: AppState,
    readonly windows: WindowManager,
    github: GithubOptions = {},
  ) {
    this.github = new Github(this, github);
  }

  async run(request: CliRequest, signal?: AbortSignal): Promise<unknown> {
    const handler = Object.hasOwn(this.handlers, request.cmd) ? this.handlers[request.cmd] : undefined;
    if (!handler) throw new UserError("not_supported", "This command is not known. The filemark command and the app may be different versions.");
    try {
      return await (handler as (r: CliRequest, c: CommandContext, s?: AbortSignal) => unknown)(request, this, signal);
    } finally {
      // Saved before the answer, so a read that goes to the files right after sees it.
      this.state.flush();
    }
  }

  find(key: string): Project {
    const match = matchProject(this.state.projects, key);
    if (match.kind === "one") return match.project;
    if (match.kind === "many") {
      const list = match.projects.map((p) => `  ${p.id}  ${p.name}  ${foldersOf(p)}`).join("\n");
      throw new UserError("ambiguous", `More than one project matches "${key}". Use an id:\n${list}`);
    }
    if (!key.startsWith(sep)) {
      const names = this.state.projects.map((p) => p.name);
      throw new UserError("not_found", `No project matches "${key}".${didYouMean(key, names)} See: filemark project list`);
    }
    // A path is the folder the command ran in. Naming a project comes first:
    // adding this folder may make a project that overlaps one already there.
    const names = this.state.projects.map((p) => `  ${p.name}  ${foldersOf(p)}`).join("\n");
    throw new UserError(
      "not_found",
      `No project contains ${key}. Name one with --project NAME (or as PROJECT where the command takes it)${names ? `:\n${names}` : "."}\n${this.addHint(key, "Or make this folder a project")}`,
    );
  }

  /** Deepest folder first; an open project wins when two have the same folder. */
  locate(path: string, within?: Project): { project: Project; address: FileAddress } {
    const settings = this.settingsAt(path);
    if (settings) return settings;
    const matches = foldersContaining(within ? [within] : this.state.projects, path).filter((m) => m.relPath !== "");
    const best = matches[0];
    if (!best) {
      const parent = path.slice(0, path.lastIndexOf(sep)) || sep;
      throw new UserError("not_found", this.namedProject(path) ?? `No project contains ${path}\n${this.addHint(parent, "Add its folder first")}`);
    }
    const root = realPath(best.folder.path);
    const equal = matches.filter((m) => realPath(m.folder.path) === root);
    const chosen = equal.find((m) => this.windows.isOpen(m.project.id)) ?? best;
    return { project: chosen.project, address: { folderId: chosen.folder.id, relPath: chosen.relPath } };
  }

  /** What to say when a path that is not there ends in the name of a project: the name was typed as a file. */
  namedProject(path: string): string | null {
    if (existsSync(path)) return null;
    const name = path.slice(path.lastIndexOf(sep) + 1).toLowerCase();
    const project = this.state.projects.find((p) => p.name.toLowerCase() === name);
    return project ? `Nothing is at ${path}. ${project.name} is a project: name it with --project ${quote(project.name)}, where the command takes one.` : null;
  }

  /**
   * settings.jsonc is in no project: a window edits it. The one that holds its
   * unsaved text, else the one in front, else any open one.
   */
  private settingsAt(path: string): { project: Project; address: FileAddress } | null {
    const file = settingsPath(this.state.home);
    if (path !== file && realPath(path) !== realPath(file)) return null;
    const open = this.state.projects.filter((p) => this.windows.isOpen(p.id));
    const front = this.windows.focused()?.projectId;
    const project =
      open.find((p) => unsavedList(this, p).some((u) => isSettingsFile(u.file))) ?? open.find((p) => p.id === front) ?? open[0];
    if (!project) throw new UserError("not_open", `${file} is read and edited in a project window, and none is open. Open one: filemark project open NAME --background`);
    return { project, address: SETTINGS_FILE_ADDRESS };
  }

  /**
   * The command that makes this folder a project without changing what any
   * window shows; none when the folder holds a project's folder, since a
   * folder above others would make projects overlap.
   */
  private addHint(dir: string, lead: string): string {
    const overlap = projectsInside(this.state.projects, dir);
    if (overlap.length === 0) return `${lead}: filemark project add ${quote(dir)} --no-open`;
    const names = overlap.map((p) => p.name).join(", ");
    return `${dir} holds the folders of other projects (${names}), so adding it would overlap them. Use a folder that holds none: filemark project add FOLDER --no-open`;
  }

  pathOf(project: Project, file: FileAddress): string | null {
    const folder = project.folders.find((f) => f.id === file.folderId);
    return folder ? resolveInFolder(folder, file.relPath) : null;
  }

  async waitForSession(project: Project, done: () => boolean): Promise<boolean> {
    const deadline = Date.now() + SHOWN_TIMEOUT_MS;
    while (!done()) {
      if (Date.now() > deadline || !this.windows.isOpen(project.id)) return false;
      await new Promise((r) => setTimeout(r, SHOWN_CHECK_MS));
    }
    return true;
  }

  windowOf(project: Project): AppWindow {
    const win = this.windows.forProject(project.id);
    if (win) return win;
    // The name when it is unique, so the hint reads well; else the id.
    const key = matchProject(this.state.projects, project.name).kind === "one" ? project.name : project.id;
    throw new UserError("not_open", `Project "${project.name}" is not open. Open it with: filemark project open ${quote(key)} --background`);
  }

  async ask(project: Project, request: WindowRequest): Promise<unknown> {
    const answer = await this.windowOf(project).request(request);
    if (!answer.ok) throw new UserError(answer.error.code, answer.error.message);
    return answer.data;
  }

  /** What the sidebar lists: from the window when it is open, else straight
   *  from disk by the same setting for all files. An open window looks at the
   *  disk first: its own list is up to a second behind an edit. */
  async files(project: Project, as: "on-disk" | "as-listed" = "on-disk"): Promise<{ entry: FileEntry; path: string }[]> {
    const win = this.windows.forProject(project.id);
    const out: { entry: FileEntry; path: string }[] = [];
    if (win) {
      if (as === "on-disk") await Promise.all([...win.watchers.values()].map((w) => w.rescanNow()));
      for (const snap of await win.snapshots(project)) {
        for (const entry of snap.files) out.push({ entry, path: join(snap.folder.path, entry.relPath) });
      }
      return out;
    }
    for (const folder of project.folders) {
      try {
        const { files } = await walkFolder(folder, showsAll(this.state, project.id));
        const sorted = [...files.values()].sort((a, b) => a.relPath.localeCompare(b.relPath, "en", { numeric: true }));
        for (const entry of sorted) out.push({ entry, path: join(folder.path, entry.relPath) });
      } catch (err) {
        log("warn", `Could not list ${folder.path}`, err);
      }
    }
    return out;
  }

  describe(project: Project): ProjectDescription {
    return {
      id: project.id,
      name: project.name,
      open: this.windows.isOpen(project.id),
      folders: project.folders.map((f) => {
        const from = this.github.info(project, f);
        const github = from && { repo: from.repo, ref: from.ref, refKind: from.refKind, dir: from.dir, url: from.url, updatedAt: from.updatedAt, problem: from.problem };
        return { path: f.path, label: f.label, missing: !isFolder(f.path), ...(f.only && { only: f.only }), ...(github && { github }) };
      }),
      lastOpenedAt: project.lastOpenedAt,
    };
  }
}

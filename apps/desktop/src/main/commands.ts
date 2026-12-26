import { app } from "electron";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, sep } from "node:path";
import type { CliRequest, FileAddress, FileEntry, OpenTarget, Project } from "../shared/contract";
import { NO_FOLDERS } from "../shared/noFolders";
import { UserError } from "./errors";
import { isRenderable } from "./fileRules";
import { resolveInFolder, walkFolder } from "./files";
import { findHeadings, matchHeading } from "./headings";
import { log } from "./log";
import { foldersContaining, matchProject, realPath, sameFile } from "./match";
import { searchFiles } from "./search";
import type { AppState } from "./state";
import type { WindowManager } from "./windows";

/** How long to wait for a window to confirm that it shows a file. */
const SHOWN_TIMEOUT_MS = 8000;
const SHOWN_CHECK_MS = 25;

/** Everything the app can do, used by the CLI, the menu and the windows alike. */
export class Commands {
  constructor(
    private readonly state: AppState,
    private readonly windows: WindowManager,
  ) {}

  async run(request: CliRequest): Promise<unknown> {
    switch (request.cmd) {
      case "status":
        return {
          running: true,
          version: app.getVersion(),
          pid: process.pid,
          projects: this.state.projects.length,
          open: this.state.projects.filter((p) => this.windows.isOpen(p.id)).map((p) => this.describe(p)),
        };
      case "project.list":
        return this.state.projects.map((p) => this.describe(p));
      case "project.add": {
        const { project, created } = this.addProject(request.paths, request.name);
        if (request.open) this.windows.openProject(project, { raise: !request.background });
        return { ...this.describe(project), created };
      }
      case "project.open": {
        const project = this.find(request.project);
        this.windows.openProject(project, { raise: !request.background });
        return this.describe(project);
      }
      case "project.close": {
        const project = this.find(request.project);
        const wasOpen = this.windows.closeProject(project.id);
        return { ...this.describe(project), wasOpen };
      }
      case "project.rename": {
        const project = this.find(request.project);
        await this.renameProject(project, request.name);
        return this.describe(project);
      }
      case "project.remove": {
        const project = this.find(request.project);
        const description = this.describe(project);
        this.removeProject(project);
        return { ...description, open: false };
      }
      case "folder.add": {
        const project = this.find(request.project);
        await this.addFolders(project, [request.path]);
        return this.describe(project);
      }
      case "folder.remove": {
        const project = this.find(request.project);
        const folder = project.folders.find((f) => f.path === request.path || realPath(f.path) === realPath(request.path));
        if (!folder) throw new UserError("not_found", `"${request.path}" is not a folder of project "${project.name}".`);
        await this.removeFolder(project, folder.id);
        return this.describe(project);
      }
      case "file.list": {
        const files = await this.files(this.find(request.project));
        return files.map(({ entry, path }) => ({ path, relPath: entry.relPath, size: entry.size, mtimeMs: entry.mtimeMs }));
      }
      case "file.open":
        return this.openFile(request.path, request.target, !request.background);
      case "tab.list": {
        const project = this.find(request.project);
        const { tabs, active } = this.state.session(project.id).value;
        return tabs.flatMap((tab) => {
          const path = this.pathOf(project, tab);
          return path ? [{ path, active: sameFile(tab, active) }] : [];
        });
      }
      case "tab.close":
        return this.closeTab(request.path);
      case "search": {
        if (!request.query.trim()) throw new UserError("invalid", "The search text is empty.");
        if (!Number.isInteger(request.limit) || request.limit < 1) throw new UserError("invalid", "The limit must be 1 or more.");
        return searchFiles(await this.files(this.find(request.project)), request.query, request.limit);
      }
      default:
        throw new UserError("not_supported", "This command is not known. The filemark command and the app may be different versions.");
    }
  }

  /** Needs a folder or a name. Without a name it is called like the first folder. */
  addProject(paths: string[], name?: string): { project: Project; created: boolean } {
    if (paths.length === 0 && name === undefined) throw new UserError("invalid", "Give a folder or a name.");
    const cleanName = name === undefined ? undefined : checkName(name);
    paths.forEach(requireFolder);
    // Adding the same folders again returns the project that has them.
    const existing = this.projectWith(paths);
    if (existing) return { project: existing, created: false };
    return { project: this.state.addProject(paths, cleanName), created: true };
  }

  /** The project that has all of these folders. */
  projectWith(paths: string[]): Project | undefined {
    if (paths.length === 0) return undefined;
    const wanted = new Set(paths.map(realPath));
    return this.state.projects.find((p) => {
      const has = new Set(p.folders.map((f) => realPath(f.path)));
      return [...wanted].every((w) => has.has(w));
    });
  }

  async addFolders(project: Project, paths: string[]): Promise<void> {
    paths.forEach(requireFolder);
    for (const path of paths) this.state.addFolder(project, path);
    await this.windows.projectChanged(project);
  }

  async removeFolder(project: Project, folderId: string): Promise<void> {
    if (!project.folders.some((f) => f.id === folderId)) throw new UserError("not_found", "This folder is not in the project.");
    this.state.removeFolder(project, folderId);
    await this.windows.projectChanged(project);
  }

  async renameProject(project: Project, name: string): Promise<void> {
    this.state.updateProject(project, { name: checkName(name) });
    await this.windows.projectChanged(project);
  }

  removeProject(project: Project): void {
    this.windows.retireProject(project.id);
    this.state.removeProject(project.id);
  }

  /** Dropped or opened from outside: folders become projects, files open. */
  async openPath(path: string, raise: boolean): Promise<void> {
    if (isFolder(path)) this.windows.openProject(this.addProject([path]).project, { raise });
    else await this.openFile(path, {}, raise);
  }

  find(key: string): Project {
    const match = matchProject(this.state.projects, key);
    if (match.kind === "one") return match.project;
    if (match.kind === "many") {
      const list = match.projects.map((p) => `  ${p.id}  ${p.name}  ${p.folders[0]?.path ?? NO_FOLDERS}`).join("\n");
      throw new UserError("ambiguous", `More than one project matches "${key}". Use an id:\n${list}`);
    }
    const hint = key.startsWith(sep) ? ` Add it with: filemark project add ${quote(key)}` : " See: filemark project list";
    throw new UserError("not_found", `No project matches "${key}".${hint}`);
  }

  async openFile(path: string, target: OpenTarget, raise: boolean): Promise<unknown> {
    const kind = statSync(path, { throwIfNoEntry: false });
    if (!kind) throw new UserError("not_found", `File not found: ${path}`);
    if (!kind.isFile()) throw new UserError("invalid", `Not a file: ${path}. To open a folder as a project: filemark project add ${quote(path)}`);
    if (!isRenderable(path)) throw new UserError("not_supported", `Filemark can't show this kind of file: ${path}`);
    const { project, address } = this.locate(path);
    const resolved = target.heading === undefined ? target : { ...target, ...(await resolveHeading(path, target.heading)) };
    const win = this.windows.openProject(project, { raise });
    win.send({ type: "open-file", file: address, target: resolved });
    const shown = await this.waitForSession(project, () => sameFile(this.state.session(project.id).value.active, address));
    if (!shown) log("warn", `The window did not confirm that it shows ${path}`);
    return { project: project.name, projectId: project.id, path, target: resolved, shown };
  }

  private async closeTab(path: string): Promise<unknown> {
    const { project, address } = this.locate(path);
    const session = this.state.session(project.id);
    const hasTab = (): boolean => session.value.tabs.some((t) => sameFile(t, address));
    if (!hasTab()) throw new UserError("not_found", `No open tab for ${path} in project "${project.name}".`);
    const win = this.windows.forProject(project.id);
    if (win) {
      win.send({ type: "close-tab", file: address });
      if (!(await this.waitForSession(project, () => !hasTab()))) {
        throw new UserError("internal", "The window did not close the tab in time.");
      }
    } else {
      const s = session.value;
      s.tabs = s.tabs.filter((t) => !sameFile(t, address));
      if (sameFile(s.active, address)) s.active = s.tabs[0] ?? null;
      session.save();
    }
    return { project: project.name, projectId: project.id, path };
  }

  /** The project and address for a file path, deepest folder first; an open
   *  project wins when two have the same folder. */
  private locate(path: string): { project: Project; address: FileAddress } {
    const matches = foldersContaining(this.state.projects, path).filter((m) => m.relPath !== "");
    const best = matches[0];
    if (!best) {
      const parent = path.slice(0, path.lastIndexOf(sep)) || sep;
      throw new UserError("not_found", `No project contains ${path}\nAdd its folder first: filemark project add ${quote(parent)}`);
    }
    const root = realPath(best.folder.path);
    const equal = matches.filter((m) => realPath(m.folder.path) === root);
    const chosen = equal.find((m) => this.windows.isOpen(m.project.id)) ?? best;
    return { project: chosen.project, address: { folderId: chosen.folder.id, relPath: chosen.relPath } };
  }

  private async waitForSession(project: Project, done: () => boolean): Promise<boolean> {
    const deadline = Date.now() + SHOWN_TIMEOUT_MS;
    while (!done()) {
      if (Date.now() > deadline || !this.windows.isOpen(project.id)) return false;
      await new Promise((r) => setTimeout(r, SHOWN_CHECK_MS));
    }
    return true;
  }

  private async files(project: Project): Promise<{ entry: FileEntry; path: string }[]> {
    const win = this.windows.forProject(project.id);
    const out: { entry: FileEntry; path: string }[] = [];
    if (win) {
      for (const snap of await win.snapshots(project)) {
        for (const entry of snap.files) out.push({ entry, path: join(snap.folder.path, entry.relPath) });
      }
      return out;
    }
    for (const folder of project.folders) {
      try {
        const { files } = await walkFolder(folder);
        const sorted = [...files.values()].sort((a, b) => a.relPath.localeCompare(b.relPath, "en", { numeric: true }));
        for (const entry of sorted) out.push({ entry, path: join(folder.path, entry.relPath) });
      } catch (err) {
        log("warn", `Could not list ${folder.path}`, err);
      }
    }
    return out;
  }

  private pathOf(project: Project, file: FileAddress): string | null {
    const folder = project.folders.find((f) => f.id === file.folderId);
    return folder ? resolveInFolder(folder, file.relPath) : null;
  }

  private describe(project: Project): Record<string, unknown> {
    return {
      id: project.id,
      name: project.name,
      open: this.windows.isOpen(project.id),
      folders: project.folders.map((f) => ({ path: f.path, label: f.label, missing: !isFolder(f.path) })),
      lastOpenedAt: project.lastOpenedAt,
    };
  }
}

export const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

function requireFolder(path: string): void {
  if (!statSync(path, { throwIfNoEntry: false })) throw new UserError("not_found", `Folder not found: ${path}`);
  if (!isFolder(path)) throw new UserError("invalid", `Not a folder: ${path}`);
}

function checkName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new UserError("invalid", "The project name is empty.");
  return clean;
}

const quote = (path: string): string => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);

async function resolveHeading(path: string, wanted: string): Promise<OpenTarget> {
  const headings = findHeadings(await readFile(path, "utf8"));
  const found = matchHeading(headings, wanted);
  if (found) return { heading: found.text, line: found.line };
  const list = headings.slice(0, 15).map((h) => `  ${h.text}`).join("\n");
  throw new UserError("not_found", `No heading "${wanted}" in ${path}.${list ? ` Headings:\n${list}` : ""}`);
}

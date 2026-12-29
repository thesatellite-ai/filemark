import { app } from "electron";
import { statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";
import { fileId, type FileAddress, type OpenTarget, type PaneSide, type Project, type ProjectFolder, type ViewMode } from "../../shared/contract";
import { LOG_NAME } from "../../shared/paths";
import { LABELS_KEY, VIEWS_KEY } from "../../shared/shelfKeys";
import type { CoreRequest, PaneInfo, RunResult, SideAnswer, SideInfo } from "../../shared/requests/core";
import { UserError } from "../errors";
import { isRenderable } from "../fileRules";
import { foldIn, shownBy } from "../edit/actions";
import { showsAll } from "../edit/view";
import { findHeadings, matchHeading } from "../headings";
import { followPath } from "../links";
import { log } from "../log";
import type { Got } from "../github";
import type { GithubFolderInfo } from "../../shared/requests/github";
import { isLinkText } from "../../shared/githubLink";
import { holds } from "../../shared/onlyFiles";
import { foldersContaining, realPath, sameFile } from "../match";
import { settingsPath } from "../settingsFile";
import { readViews, shownGroup, tabsOf } from "../tabGroups";
import { type AppRequest, windowState } from "./app";
import type { FileRequest } from "./files";
import { showGroup } from "./groups";
import type { CommandContext, Handlers } from "./handlers";
import { sameName } from "../../shared/sameText";
import { nameTaken } from "../state";

export const coreHandlers: Handlers<Exclude<CoreRequest, FileRequest | AppRequest>> = {
  status: (_r, c) => ({
    running: true,
    version: app.getVersion(),
    pid: process.pid,
    projects: c.state.projects.length,
    open: c.state.projects.filter((p) => c.windows.isOpen(p.id)).map((p) => c.describe(p)),
    log: join(c.state.home, LOG_NAME),
    settings: c.state.settings.status(),
  }),
  "project.list": (_r, c) => c.state.projects.map((p) => c.describe(p)),
  async "project.add"(r, c, signal) {
    const { project, created } = r.links?.length ? await addFromGithub(c, r.paths, r.links, r, signal) : addProject(c, r.paths, r.name);
    if (r.open) c.windows.openProject(project, { raise: !r.background });
    return { ...c.describe(project), created };
  },
  "project.open"(r, c) {
    const project = c.find(r.project);
    c.windows.openProject(project, { raise: !r.background });
    return c.describe(project);
  },
  async "project.close"(r, c) {
    const project = c.find(r.project);
    const ended = await c.windows.closeProject(project.id);
    if (ended === "kept") throw new UserError("canceled", `${project.name} stayed open: Cancel was pressed when it asked to save its changes.`);
    return { ...c.describe(project), wasOpen: ended === "closed" };
  },
  async "project.rename"(r, c) {
    const project = c.find(r.project);
    await renameProject(c, project, r.name);
    return c.describe(project);
  },
  async "project.remove"(r, c) {
    const project = c.find(r.project);
    const description = c.describe(project);
    const kept = await removeProject(c, project);
    return { ...description, open: false, kept };
  },
  async "folder.add"(r, c) {
    const project = c.find(r.project);
    await addTo(c, project, [r.path]);
    return c.describe(project);
  },
  async "folder.get"(r, c, signal) {
    c.find(r.project);
    const got = await c.github.get(r.link, { account: r.account, signal });
    try {
      // Looked up again: getting the files can take minutes.
      const project = c.find(r.project);
      c.github.attach(project, got);
      await c.windows.projectChanged(project);
      return c.describe(project);
    } finally {
      await got.letGo();
    }
  },
  async "folder.remove"(r, c) {
    const project = c.find(r.project);
    const folder = isLinkText(r.path) ? c.github.folderFor(project, r.path) : project.folders.find((f) => f.path === r.path || realPath(f.path) === realPath(r.path));
    let kept: string | null = null;
    if (folder) kept = await removeFolder(c, project, folder.id);
    else {
      const file = fileAddedAlone(project, r.path);
      if (!file) throw new UserError("not_found", `"${r.path}" is not a folder of project "${project.name}", nor a file added to it by itself.`);
      const after = c.github.leaving([file.folder]);
      c.state.removeFile(project, file.folder, file.relPath);
      await c.windows.projectChanged(project);
      kept = await after();
    }
    return { ...c.describe(project), kept };
  },
  async "file.list"(r, c) {
    const files = await c.files(c.find(r.project));
    return files.map(({ entry, path }) => ({ path, relPath: entry.relPath, size: entry.size, mtimeMs: entry.mtimeMs }));
  },
  "file.open"(r, c) {
    // The group first, so the file opens in it.
    if (r.group !== undefined) showGroup(c, c.locate(r.path).project, r.group);
    return followPath(c, r.path, r.target, !r.background);
  },
  async "project.show"(r, c) {
    const project = c.find(r.project);
    const session = c.state.session(project.id).value;
    const shown = shownGroup(session);
    const win = c.windows.forProject(project.id);
    return {
      ...c.describe(project),
      folders: await foldersData(c, project),
      groups: session.groups.map((g, i) => ({ id: g.id, name: g.name, number: i + 1, locked: g.locked, shown: g === shown, tabs: tabsOf(session, g).tabs.length })),
      tabs: tabsOf(session, shown).tabs.flatMap((t) => {
        const path = c.pathOf(project, t);
        return path ? [{ path, active: sameFile(t, session.active) }] : [];
      }),
      window: win ? windowState(win) : null,
    };
  },
  "folder.list": (r, c) => foldersData(c, c.find(r.project)),
  async "folder.rename"(r, c) {
    const project = c.find(r.project);
    const folder = folderOf(c, project, r.path);
    const label = r.name.trim() === "" || r.name.trim() === folder.label ? null : r.name.trim();
    if (c.windows.isOpen(project.id)) await c.ask(project, { ask: "folder.label", folderId: folder.id, label });
    else {
      const shelf = c.state.shelf(project.id);
      const labels = { ...((shelf.value[LABELS_KEY] as Record<string, string> | undefined) ?? {}) };
      if (label === null) delete labels[folder.id];
      else labels[folder.id] = label;
      shelf.value[LABELS_KEY] = labels;
      shelf.save();
    }
    return (await foldersData(c, project)).find((f) => f.id === folder.id);
  },
  async "folder.expand"(r, c) {
    const project = c.find(r.project);
    // A folder of the project by its path, name or link, else a folder inside one.
    const own = project.folders.find((f) => f.path === r.path || realPath(f.path) === realPath(r.path));
    let folder: ProjectFolder;
    let dir = "";
    if (own || !isAbsolute(r.path)) folder = own ?? folderOf(c, project, r.path);
    else {
      if (!isFolder(r.path)) throw new UserError("not_found", `There is no folder at ${r.path}`);
      const { address } = c.locate(r.path, project);
      folder = project.folders.find((f) => f.id === address.folderId)!;
      dir = address.relPath;
    }
    await c.ask(project, { ask: "folder.expand", folderId: folder.id, dir, open: r.open });
    return { project: project.name, path: dir ? join(folder.path, dir) : folder.path, open: r.open };
  },
  async "folder.rescan"(r, c) {
    const project = c.find(r.project);
    const win = c.windows.forProject(project.id);
    // A closed project has nothing to bring up to date: its files are read from disk each time.
    const changed = win ? (await Promise.all([...win.watchers.values()].map((w) => w.rescanNow()))).reduce((sum, n) => sum + n, 0) : 0;
    return { project: project.name, open: win !== undefined, changed };
  },
  commands: (r, c) => c.ask(c.find(r.project), { ask: "commands" }),
  async run(r, c) {
    const project = c.find(r.project);
    if (r.choices) return { id: r.id, choices: await c.ask(project, { ask: "choices", id: r.id, values: r.values }) };
    try {
      return await c.ask(project, { ask: "run", id: r.id, values: r.values, confirmed: r.confirmed });
    } catch (err) {
      // Closing the window was what the entry did (close, remove the project).
      if (err instanceof UserError && err.code === "window_closed") return { id: r.id, title: r.id, message: null, windowClosed: true } satisfies RunResult;
      throw err;
    }
  },
  async "side.show"(r, c) {
    const project = c.find(r.project);
    // Only an open window knows whether it has room for both sides.
    const answer = c.windows.isOpen(project.id) ? ((await c.ask(project, { ask: "side", action: { kind: "show" } })) as SideAnswer) : null;
    return sideOf(c, project, answer);
  },
  async "side.change"(r, c) {
    const project = c.find(r.project);
    const answer = (await c.ask(project, { ask: "side", action: r.action })) as SideAnswer;
    return sideOf(c, project, answer);
  },
};

/** Side by side as the session keeps it: its own tabs are the active pane.
 *  An open window adds what only it knows (`answer`); a closed one has none. */
function sideOf(c: CommandContext, project: Project, answer: SideAnswer | null): SideInfo {
  const session = c.state.session(project.id).value;
  const { split } = session;
  const kept = answer ? undefined : readViews(c.state.shelf(project.id).value[VIEWS_KEY]);
  const viewOf = (active: FileAddress, side: PaneSide): ViewMode => {
    if (answer) return answer.views[side];
    const id = fileId(active);
    return (split && split.side !== side ? split.other.views?.[id] : undefined) ?? kept?.[id] ?? "rendered";
  };
  const paneOf = (pane: { tabs: FileAddress[]; active: FileAddress | null }, side: PaneSide): PaneInfo => ({
    tabs: pane.tabs.flatMap((t) => c.pathOf(project, t) ?? []),
    active: pane.active && c.pathOf(project, pane.active),
    view: pane.active && viewOf(pane.active, side),
  });
  if (!split) {
    return { project: project.name, split: false, active: "left", leftShare: 100, left: paneOf(session, "left"), right: null, hidden: null, together: false };
  }
  const shown = paneOf(session, split.side);
  const other = paneOf(split.other, split.side === "left" ? "right" : "left");
  const [left, right] = split.side === "left" ? [shown, other] : [other, shown];
  return {
    project: project.name,
    split: true,
    active: split.side,
    leftShare: Math.round(split.ratio * 100),
    left,
    right,
    hidden: answer?.hidden ?? null,
    together: split.together ?? false,
  };
}

/** By its path, or its name in the sidebar (capitals don't matter). */
export function folderOf(c: CommandContext, project: Project, key: string): ProjectFolder {
  if (isLinkText(key)) return c.github.folderFor(project, key);
  const names = sidebarNames(c, project);
  const found =
    project.folders.find((f) => f.path === key || realPath(f.path) === realPath(key)) ??
    project.folders.find((f) => sameName(names[f.id]!, key) || sameName(f.label, key));
  if (found) return found;
  const list = project.folders.map((f) => `  ${names[f.id]}  ${f.path}`).join("\n");
  throw new UserError("not_found", `Project "${project.name}" has no folder "${key}".${list ? ` Its folders:\n${list}` : ""}`);
}

/** The files under a project folder, or under a folder inside one (./notes). */
export function inFolder<F extends { entry: { folderId: string; relPath: string } }>(c: CommandContext, project: Project, files: F[], key: string): F[] {
  const { folder, dir } = folderScope(c, project, key);
  const under = dir ? `${dir}/` : "";
  return files.filter((f) => f.entry.folderId === folder.id && f.entry.relPath.startsWith(under));
}

/** A project folder, or a directory at any depth inside one (`dir`, "" for the
 *  folder itself), from a path or a folder's name. */
export function folderScope(c: CommandContext, project: Project, key: string): { folder: ProjectFolder; dir: string } {
  const real = key.startsWith("/") ? realPath(key) : null;
  const parent = real === null ? undefined : project.folders.find((f) => real.startsWith(`${realPath(f.path)}/`) && holds(f, relative(realPath(f.path), real)));
  if (parent && real) {
    if (!isFolder(real)) throw new UserError("not_found", `Folder not found: ${key}`);
    return { folder: parent, dir: relative(realPath(parent.path), real).split(sep).join("/") };
  }
  return { folder: folderOf(c, project, key), dir: "" };
}

/** The name each folder has in the sidebar: the one the user gave it, else its own. */
export function sidebarNames(c: CommandContext, project: Project): Record<string, string> {
  const labels = (c.state.shelf(project.id).value[LABELS_KEY] as Record<string, string> | undefined) ?? {};
  return Object.fromEntries(project.folders.map((f) => [f.id, labels[f.id] ?? f.label]));
}

/** Each folder with its sidebar name and how many files Filemark shows from it. */
async function foldersData(c: CommandContext, project: Project) {
  const names = sidebarNames(c, project);
  const counts = new Map<string, number>();
  for (const { entry } of await c.files(project)) counts.set(entry.folderId, (counts.get(entry.folderId) ?? 0) + 1);
  return project.folders.map((f) => ({ id: f.id, name: names[f.id]!, ownName: f.label, path: f.path, missing: !isFolder(f.path), files: counts.get(f.id) ?? 0, ...(f.only && { only: f.only }), ...githubOf(c, project, f) }));
}

function githubOf(c: CommandContext, project: Project, folder: ProjectFolder): { github?: GithubFolderInfo } {
  const github = c.github.info(project, folder);
  return github ? { github } : {};
}

/** Needs a folder or a name. Without a name it is called like the first folder. */
export function addProject(c: CommandContext, paths: string[], name?: string): { project: Project; created: boolean } {
  if (paths.length === 0 && name === undefined) throw new UserError("invalid", "Give a folder or a name.");
  const cleanName = name === undefined ? undefined : checkName(name);
  // One word that is no folder is mostly meant as the name.
  const only = paths.length === 1 && name === undefined ? paths[0]! : null;
  if (only !== null && !statSync(only, { throwIfNoEntry: false })) {
    throw new UserError("not_found", `Folder not found: ${only}\nFor a project without a folder yet: filemark project add --name ${quote(basename(only))}`);
  }
  paths.forEach(requireFolder);
  // Adding the same folders again returns the project that has them.
  const existing = projectWith(c, paths);
  if (existing) return { project: existing, created: false };
  return { project: c.state.addProject(paths, cleanName), created: true };
}

/**
 * A project with folders from GitHub, and maybe some of this Mac. Everything
 * is got first, so when one link fails there is no project and no copy.
 */
async function addFromGithub(c: CommandContext, paths: string[], links: string[], o: { name?: string; account?: string }, signal?: AbortSignal): Promise<{ project: Project; created: boolean }> {
  const name = o.name === undefined ? undefined : checkName(o.name);
  // Before anything is got; checked again when the project is made.
  const taken = name === undefined ? undefined : c.state.projectNamed(name);
  if (taken) throw nameTaken(taken);
  paths.forEach(requireFolder);
  links.forEach((link) => void c.github.link(link));
  const got: Got[] = [];
  try {
    for (const link of links) got.push(await c.github.get(link, { account: o.account, signal }));
    const has = (p: Project): boolean => got.every((g) => p.folders.some((f) => f.source.kind === "github" && realPath(f.path) === realPath(g.path))) && (paths.length === 0 || projectWith(c, paths, [p]) !== undefined);
    const existing = c.state.projects.find(has);
    if (existing) return { project: existing, created: false };
    const project = c.state.addProject(paths, name ?? c.state.freeName(got[0]!.source.repo));
    for (const g of got) c.github.attach(project, g);
    return { project, created: true };
  } finally {
    for (const g of got) await g.letGo();
  }
}

/** The project that has all of these folders, each as a whole. */
export function projectWith(c: CommandContext, paths: string[], among: Project[] = c.state.projects): Project | undefined {
  if (paths.length === 0) return undefined;
  const wanted = new Set(paths.map(realPath));
  return among.find((p) => {
    const has = new Set(p.folders.filter((f) => !f.only).map((f) => realPath(f.path)));
    return [...wanted].every((w) => has.has(w));
  });
}

export async function addFolders(c: CommandContext, project: Project, paths: string[]): Promise<void> {
  paths.forEach(requireFolder);
  for (const path of paths) c.state.addFolder(project, path);
  await c.windows.projectChanged(project);
  await foldIn(c, project);
}

/** Folders, and files each without the rest of its folder. Nothing is added when one can't be. */
export async function addTo(c: CommandContext, project: Project, paths: string[]): Promise<void> {
  const files = paths.filter((p) => !isFolder(p));
  files.forEach((path) => checkFile(c, project, path));
  for (const path of paths) if (!files.includes(path)) c.state.addFolder(project, path);
  // After the folders, which may bring some of the files.
  for (const path of files) if (!(await inProject(c, project, path))) c.state.addFile(project, path);
  await c.windows.projectChanged(project);
  await foldIn(c, project);
}

/** Dropped on a project's window: everything joins that project and the files
 *  open there, even when another project has them too. One that can't doesn't
 *  stop the others; what went wrong is said at the end. */
export async function dropOn(c: CommandContext, project: Project, paths: string[]): Promise<void> {
  const failed: UserError[] = [];
  const each = async (list: string[], act: (path: string) => unknown): Promise<string[]> => {
    const done: string[] = [];
    for (const path of list) {
      try {
        await act(path);
        done.push(path);
      } catch (err) {
        if (!(err instanceof UserError)) throw err;
        failed.push(err);
      }
    }
    return done;
  };
  // Filemark's own settings.jsonc opens in a window and joins no project.
  const own = settingsPath(c.state.home);
  const isOwn = (path: string): boolean => realPath(path) === realPath(own);
  const files = await each(paths.filter((p) => !isFolder(p)), (path) => isOwn(path) || checkFile(c, project, path));
  const add = paths.filter(isFolder);
  for (const path of files) if (!isOwn(path) && !(await inProject(c, project, path))) add.push(path);
  if (add.length) await addTo(c, project, add);
  await each(files, (path) => openFile(c, path, {}, true, isOwn(path) ? undefined : project));
  if (failed.length === 1) throw failed[0]!;
  if (failed.length) throw new UserError(failed[0]!.code, failed.map((e) => e.message).join("\n"));
}

/** Listed in the project: added by itself, or shown by one of its whole folders. */
async function inProject(c: CommandContext, project: Project, path: string): Promise<boolean> {
  const found = foldersContaining([project], path).filter((m) => m.relPath !== "");
  if (found.some((m) => m.folder.only)) return true;
  return (await shownBy(found.map((m) => m.folder), path, showsAll(c.state, project.id))) !== null;
}

/** The folder entry and name of a file that was added without the rest of its folder. */
function fileAddedAlone(project: Project, path: string): { folder: ProjectFolder; relPath: string } | null {
  const found = foldersContaining([project], path).find((m) => m.folder.only?.includes(m.relPath));
  return found ? { folder: found.folder, relPath: found.relPath } : null;
}

function checkFile(c: CommandContext, project: Project, path: string): void {
  const kind = statSync(path, { throwIfNoEntry: false });
  if (!kind) throw new UserError("not_found", `Not found: ${path}`);
  if (!kind.isFile()) throw new UserError("invalid", `Not a file or a folder: ${path}`);
  requireShown(c, project, path);
}

/** The sidebar's rule: documents always, any other file while the project shows all files. */
function requireShown(c: CommandContext, project: Project, path: string): void {
  if (isRenderable(path) || showsAll(c.state, project.id)) return;
  throw new UserError("not_supported", `${project.name} shows documents only, so ${path} can't open. To open any file, show all files: filemark file show-all ${quote(project.name)}`);
}

/** Gives back where a copy from GitHub was kept, and why, when it was. */
export async function removeFolder(c: CommandContext, project: Project, folderId: string): Promise<string | null> {
  const folder = project.folders.find((f) => f.id === folderId);
  if (!folder) throw new UserError("not_found", "This folder is not in the project.");
  const after = c.github.leaving([folder]);
  c.state.removeFolder(project, folderId);
  await c.windows.projectChanged(project);
  return after();
}

export async function renameProject(c: CommandContext, project: Project, name: string): Promise<void> {
  c.state.updateProject(project, { name: checkName(name) });
  await c.windows.projectChanged(project);
}

/** Gives back where copies from GitHub were kept, and why, when some were. */
export function removeProject(c: CommandContext, project: Project): Promise<string | null> {
  const after = c.github.leaving(project.folders);
  c.windows.retireProject(project.id);
  c.state.removeProject(project.id);
  return after();
}

/** Dropped or opened from outside: folders become projects, files open. */
export async function openPath(c: CommandContext, path: string, raise: boolean): Promise<void> {
  if (isFolder(path)) c.windows.openProject(addProject(c, [path]).project, { raise });
  else await openFile(c, path, {}, raise);
}

/** A line past the end: the file still opens, at its last line. */
export interface MissedLine {
  line: number;
  lines: number;
}

export async function openFile(
  c: CommandContext,
  path: string,
  target: OpenTarget,
  raise: boolean,
  /** Only this project, when others may have the file too. */
  within?: Project,
): Promise<{ project: string; projectId: string; path: string; target: OpenTarget; shown: boolean; missed?: MissedLine }> {
  const kind = statSync(path, { throwIfNoEntry: false });
  if (!kind) throw new UserError("not_found", `File not found: ${path}`);
  if (!kind.isFile()) throw new UserError("invalid", `Not a file: ${path}. To open a folder as a project: filemark project add ${quote(path)}`);
  const { project, address } = c.locate(path, within);
  requireShown(c, project, path);
  const text = target.line === undefined && target.heading === undefined ? "" : await readFile(path, "utf8");
  const lines = lineCount(text);
  let resolved = target;
  let missed: MissedLine | undefined;
  let noHeading: string | undefined;
  if (target.heading !== undefined) {
    const headings = findHeadings(text);
    const found = matchHeading(headings, target.heading);
    if (found) resolved = { ...target, heading: found.text, line: found.line };
    else {
      // Open it anyway, at the top, then say why the heading was not used.
      const list = headings.slice(0, 15).map((h) => `  ${h.text}`).join("\n");
      noHeading = `No heading "${target.heading}" in ${path}. It opened at the top.${list ? ` Headings:\n${list}` : ""}`;
      resolved = { ...(target.beside && { beside: target.beside }) };
    }
  } else if (target.line !== undefined && target.line > lines) {
    missed = { line: target.line, lines };
    resolved = { ...target, line: Math.max(lines, 1) };
  }
  const win = c.windows.openProject(project, { raise });
  win.send({ type: "open-file", file: address, target: resolved });
  const shown = await c.waitForSession(project, () => sameFile(c.state.session(project.id).value.active, address));
  if (!shown) log("warn", `The window did not confirm that it shows ${path}`);
  if (noHeading) throw new UserError("not_found", noHeading);
  return { project: project.name, projectId: project.id, path, target: resolved, shown, ...(missed && { missed }) };
}

/** As an editor numbers them: a last line break does not start a line. */
export const lineCount = (text: string): number => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

export const isFolder = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** As a shell needs it, so a printed command can be pasted. */
export const quote = (path: string): string => (/^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`);

function requireFolder(path: string): void {
  if (!statSync(path, { throwIfNoEntry: false })) throw new UserError("not_found", `Folder not found: ${path}`);
  if (!isFolder(path)) throw new UserError("invalid", `Not a folder: ${path}`);
}

function checkName(name: string): string {
  const clean = name.trim();
  if (!clean) throw new UserError("invalid", "The project name is empty.");
  return clean;
}

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { holds } from "../shared/onlyFiles";
import type { FileAddress, GithubSource, Project, ProjectFolder, ProjectSession } from "../shared/contract";
import { emptyGithub, type GithubFile, readGithubFile } from "./github/stored";
import { realPath } from "./match";
import { SettingsFile } from "./settingsFile";
import { emptyReview, forgetFolder, readReview, type ReviewData, Texts } from "./review/store";
import { StateFile } from "./stateFile";
import { dropFolder, emptySession, readSession, writeSession } from "./tabGroups";
import { sameName } from "../shared/sameText";
import { UserError } from "./errors";

interface ProjectsFile {
  version: 1;
  projects: Project[];
  /** Windows to bring back at the next launch. */
  open: string[];
  /** Entries this version can't read, written back as they were so the
   *  version that made them still finds them. */
  unread: unknown[];
}

type Shelf = Record<string, unknown>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Only what the app can't work without is checked. A field that a later version
// adds must not make an older file look broken.
const isFolder = (f: unknown): f is ProjectFolder =>
  isObject(f) && typeof f.id === "string" && typeof f.path === "string" && typeof f.label === "string" &&
  (f.only === undefined || (Array.isArray(f.only) && f.only.every((o) => typeof o === "string")));

const isProject = (p: unknown): p is Project =>
  isObject(p) && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.folders) && p.folders.every(isFolder);

/** One project this version can't read is left out, not the whole list. */
function readProjects(raw: unknown, skip: (what: string) => void): ProjectsFile | null {
  if (!isObject(raw) || !Array.isArray(raw.projects) || !Array.isArray(raw.open)) return null;
  const projects: Project[] = [];
  const unread: unknown[] = [];
  for (const p of raw.projects) {
    if (isProject(p)) projects.push(p);
    else {
      unread.push(p);
      skip(isObject(p) && typeof p.name === "string" ? `the project "${p.name}"` : "a project");
    }
  }
  // Everything else, a later version number too, stays as it was.
  return { ...(raw as unknown as ProjectsFile), projects, open: raw.open.filter((id): id is string => typeof id === "string"), unread };
}

const writeProjects = ({ unread, ...file }: ProjectsFile): unknown => ({ ...file, projects: [...file.projects, ...unread] });

// No prototype, so a key such as "__proto__" is just a key.
const parseShelf = (raw: unknown): Shelf | null => (isObject(raw) ? Object.assign(Object.create(null) as Shelf, raw) : null);

export class AppState {
  private readonly projectsFile: StateFile<ProjectsFile>;
  private readonly sessions = new Map<string, StateFile<ProjectSession>>();
  private readonly shelves = new Map<string, StateFile<Shelf>>();
  private readonly reviews = new Map<string, StateFile<ReviewData>>();

  /** Called when projects or their folders are added, renamed or removed. */
  onProjectsChanged: () => void = () => {};

  /** Called when settings.jsonc gives other values or other problems. */
  onSettingsChanged: (parts: ("theme" | "settings")[]) => void = () => {};
  private settingsFile: SettingsFile | null = null;

  /** No projects file yet: Filemark was never used with this home. */
  readonly isNew: boolean;

  /** `readOnly`: for the filemark command with the app closed; it reads the
   *  stored files and never writes one (see StateFile). */
  constructor(
    readonly home: string,
    readonly readOnly = false,
  ) {
    if (!readOnly) mkdirSync(home, { recursive: true, mode: 0o700 });
    this.isNew = !existsSync(join(home, "projects.json"));
    this.projectsFile = new StateFile<ProjectsFile>(join(home, "projects.json"), { version: 1, projects: [], open: [], unread: [] }, readProjects, writeProjects, readOnly);
  }

  get projects(): Project[] {
    return this.projectsFile.value.projects;
  }

  get openIds(): string[] {
    return this.projectsFile.value.open.filter((id) => this.project(id));
  }

  setOpenIds(ids: string[]): void {
    this.projectsFile.value.open = ids;
    this.projectsFile.saveNow();
  }

  project(id: string): Project | undefined {
    return this.projects.find((p) => p.id === id);
  }

  /** The project with this name, capitals and Unicode form aside; `except` itself does not count. */
  projectNamed(name: string, except?: Project): Project | undefined {
    return this.projects.find((p) => p !== except && sameName(p.name, name));
  }

  /** The name, or the name with the first number that is free ("Notes 2"). */
  freeName(name: string): string {
    if (!this.projectNamed(name)) return name;
    let n = 2;
    while (this.projectNamed(`${name} ${n}`)) n++;
    return `${name} ${n}`;
  }

  /** `name` can only be left out when there is a folder to name it after; that
   *  name gets a number when a project has it already. A name that was given
   *  must be free: two projects never share one. */
  addProject(paths: string[], name?: string): Project {
    if (name !== undefined) {
      const taken = this.projectNamed(name);
      if (taken) throw nameTaken(taken);
    }
    const folders: ProjectFolder[] = [];
    for (const path of paths) if (!folders.some((f) => realPath(f.path) === realPath(path))) folders.push(newFolder(path));
    const project: Project = {
      id: randomUUID(),
      name: name ?? this.freeName(folders[0]!.label),
      folders,
      addedAt: Date.now(),
      lastOpenedAt: null,
    };
    this.projects.push(project);
    this.projectsFile.saveNow();
    this.onProjectsChanged();
    return project;
  }

  /** Apply a change to a project and store it. */
  updateProject(project: Project, change: Partial<Pick<Project, "name" | "lastOpenedAt">>): void {
    if (change.name !== undefined) {
      const taken = this.projectNamed(change.name, project);
      if (taken) throw nameTaken(taken);
    }
    Object.assign(project, change);
    this.projectsFile.saveNow();
    if (change.name !== undefined) this.onProjectsChanged();
  }

  /** The whole folder: one the project had only some files of keeps its id, so
   *  its tabs and stars stay, and now brings the rest too. */
  addFolder(project: Project, path: string): ProjectFolder {
    const existing = project.folders.find((f) => realPath(f.path) === realPath(path));
    if (existing && !existing.only) return existing;
    const folder = existing ?? newFolder(path);
    if (existing) delete existing.only;
    else project.folders.push(folder);
    this.projectsFile.saveNow();
    this.onProjectsChanged();
    return folder;
  }

  /** A folder of a copy from GitHub, or one file of it. The same one again stays as it is. */
  addGithubFolder(project: Project, from: { path: string; label: string; source: GithubSource }): ProjectFolder {
    const { file } = from.source;
    const existing = project.folders.find((f) => realPath(f.path) === realPath(from.path));
    if (existing) return existing;
    const folder: ProjectFolder = { ...newFolder(from.path), label: from.label, source: from.source, ...(file !== undefined && { only: [file] }) };
    project.folders.push(folder);
    this.projectsFile.saveNow();
    this.onProjectsChanged();
    return folder;
  }

  /** One file, without the rest of its folder. */
  addFile(project: Project, path: string): FileAddress {
    const dir = dirname(path);
    const relPath = nameOnDisk(path);
    let folder = project.folders.find((f) => realPath(f.path) === realPath(dir));
    if (!folder) project.folders.push((folder = { ...newFolder(dir), only: [] }));
    if (!holds(folder, relPath)) folder.only = [...folder.only!, relPath];
    this.projectsFile.saveNow();
    this.onProjectsChanged();
    return { folderId: folder.id, relPath };
  }

  /** Takes out a file that was added by itself; its folder entry goes with the last one. */
  removeFile(project: Project, folder: ProjectFolder, relPath: string): void {
    const left = folder.only!.filter((o) => o !== relPath);
    if (left.length === 0) return this.removeFolder(project, folder.id);
    folder.only = left;
    this.projectsFile.saveNow();
    const file = this.session(project.id);
    dropFolder(file.value, folder.id, (rel) => !holds(folder, rel));
    file.save();
    forgetFolder(this.review(project.id).value, folder.id, (rel) => !holds(folder, rel));
    this.review(project.id).save();
    this.onProjectsChanged();
  }

  /** After Filemark itself made, renamed or moved files. */
  setOnly(folder: ProjectFolder, only: string[]): void {
    folder.only = only;
    this.projectsFile.saveNow();
  }

  removeFolder(project: Project, folderId: string): void {
    project.folders = project.folders.filter((f) => f.id !== folderId);
    this.projectsFile.saveNow();
    const file = this.session(project.id);
    dropFolder(file.value, folderId);
    file.save();
    forgetFolder(this.review(project.id).value, folderId);
    delete this.review(project.id).value.folders[folderId];
    this.review(project.id).save();
    this.onProjectsChanged();
  }

  removeProject(id: string): void {
    this.projectsFile.value.projects = this.projects.filter((p) => p.id !== id);
    this.projectsFile.value.open = this.projectsFile.value.open.filter((o) => o !== id);
    this.projectsFile.saveNow();
    this.session(id).remove();
    this.shelf(id).remove();
    this.sessions.delete(id);
    this.shelves.delete(id);
    this.review(id).remove();
    this.reviewTexts(id).remove();
    this.reviews.delete(id);
    this.onProjectsChanged();
  }

  session(projectId: string): StateFile<ProjectSession> {
    let file = this.sessions.get(projectId);
    if (!file) {
      file = new StateFile(join(this.home, "sessions", `${projectId}.json`), emptySession(), readSession, writeSession, this.readOnly);
      this.sessions.set(projectId, file);
    }
    return file;
  }

  /** Stored values for one project, or the shared ones when id is null. */
  /** The settings, kept in settings.jsonc; read (and moved from 0.1.1) on first use. */
  get settings(): SettingsFile {
    this.settingsFile ??= new SettingsFile(this.home, (parts) => this.onSettingsChanged(parts), this.readOnly);
    return this.settingsFile;
  }

  shelf(projectId: string | null): StateFile<Shelf> {
    const name = projectId ?? "global";
    let file = this.shelves.get(name);
    if (!file) {
      file = new StateFile(join(this.home, "storage", `${name}.json`), Object.create(null) as Shelf, parseShelf, undefined, this.readOnly);
      this.shelves.set(name, file);
    }
    return file;
  }

  /** The copies from GitHub: which there are and how each was reached. */
  get github(): StateFile<GithubFile> {
    this.githubFile ??= new StateFile(join(this.home, "github.json"), emptyGithub(), readGithubFile, undefined, this.readOnly);
    return this.githubFile;
  }
  private githubFile: StateFile<GithubFile> | null = null;

  /** Notes, review requests and changes from outside. */
  review(projectId: string): StateFile<ReviewData> {
    let file = this.reviews.get(projectId);
    if (!file) {
      file = new StateFile(join(this.home, "review", `${projectId}.json`), emptyReview(), readReview, undefined, this.readOnly);
      this.reviews.set(projectId, file);
    }
    return file;
  }

  /** The earlier texts of a project's files. */
  reviewTexts(projectId: string): Texts {
    return new Texts(join(this.home, "review", projectId), this.readOnly);
  }

  /** Stops watching settings.jsonc, when the app quits. */
  close(): void {
    this.settingsFile?.close();
  }

  flush(): void {
    for (const file of [...this.sessions.values(), ...this.shelves.values(), ...this.reviews.values()]) file.flush();
  }
}

/** Two projects with one name would make every command that names them ambiguous. */
export function nameTaken(project: Project): UserError {
  return new UserError("invalid", `A project is already called "${project.name}" (id ${project.id}). Choose another name. Capitals and accents don't make a name different.`);
}

/** The name as the disk writes it, when it was typed in other capitals. */
function nameOnDisk(path: string): string {
  const typed = basename(path);
  const real = basename(realPath(path));
  return real.normalize().toLowerCase() === typed.normalize().toLowerCase() ? real : typed;
}

function newFolder(path: string): ProjectFolder {
  return { id: randomUUID(), path, label: basename(path) || path, source: { kind: "local" } };
}

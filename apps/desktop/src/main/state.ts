import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { Project, ProjectFolder, ProjectSession } from "../shared/contract";
import { realPath } from "./match";
import { StateFile } from "./stateFile";

interface ProjectsFile {
  version: 1;
  projects: Project[];
  /** Windows to bring back at the next launch. */
  open: string[];
}

type Shelf = Record<string, unknown>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// Only what the app can't work without is checked. A field that a later version
// adds must not make an older file look broken.
const isFolder = (f: unknown): f is ProjectFolder =>
  isObject(f) && typeof f.id === "string" && typeof f.path === "string" && typeof f.label === "string";

const isProject = (p: unknown): p is Project =>
  isObject(p) && typeof p.id === "string" && typeof p.name === "string" && Array.isArray(p.folders) && p.folders.every(isFolder);

const isProjectsFile = (raw: unknown): raw is ProjectsFile =>
  isObject(raw) && Array.isArray(raw.projects) && Array.isArray(raw.open) && raw.projects.every(isProject);

const isSession = (raw: unknown): raw is ProjectSession => isObject(raw) && Array.isArray(raw.tabs) && isObject(raw.scroll);

const emptySession = (): ProjectSession => ({ tabs: [], active: null, scroll: {}, bounds: null });

// No prototype, so a key such as "__proto__" is just a key.
const parseShelf = (raw: unknown): Shelf | null => (isObject(raw) ? Object.assign(Object.create(null) as Shelf, raw) : null);

export class AppState {
  private readonly projectsFile: StateFile<ProjectsFile>;
  private readonly sessions = new Map<string, StateFile<ProjectSession>>();
  private readonly shelves = new Map<string, StateFile<Shelf>>();

  /** Called when projects or their folders are added, renamed or removed. */
  onProjectsChanged: () => void = () => {};

  constructor(readonly home: string) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    this.projectsFile = new StateFile(join(home, "projects.json"), { version: 1, projects: [], open: [] }, (raw) => (isProjectsFile(raw) ? raw : null));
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

  /** `name` can only be left out when there is a folder to name it after. */
  addProject(paths: string[], name?: string): Project {
    const folders: ProjectFolder[] = [];
    for (const path of paths) if (!folders.some((f) => realPath(f.path) === realPath(path))) folders.push(newFolder(path));
    const project: Project = {
      id: randomUUID(),
      name: name ?? folders[0]!.label,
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
    Object.assign(project, change);
    this.projectsFile.saveNow();
    if (change.name !== undefined) this.onProjectsChanged();
  }

  addFolder(project: Project, path: string): ProjectFolder {
    const existing = project.folders.find((f) => realPath(f.path) === realPath(path));
    if (existing) return existing;
    const folder = newFolder(path);
    project.folders.push(folder);
    this.projectsFile.saveNow();
    this.onProjectsChanged();
    return folder;
  }

  removeFolder(project: Project, folderId: string): void {
    project.folders = project.folders.filter((f) => f.id !== folderId);
    this.projectsFile.saveNow();
    const file = this.session(project.id);
    const s = file.value;
    s.tabs = s.tabs.filter((t) => t.folderId !== folderId);
    if (s.active?.folderId === folderId) s.active = s.tabs[0] ?? null;
    for (const key of Object.keys(s.scroll)) if (key.startsWith(`${folderId}:`)) delete s.scroll[key];
    file.save();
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
    this.onProjectsChanged();
  }

  session(projectId: string): StateFile<ProjectSession> {
    let file = this.sessions.get(projectId);
    if (!file) {
      file = new StateFile(join(this.home, "sessions", `${projectId}.json`), emptySession(), (raw) => (isSession(raw) ? raw : null));
      this.sessions.set(projectId, file);
    }
    return file;
  }

  /** Stored values for one project, or the shared ones when id is null. */
  shelf(projectId: string | null): StateFile<Shelf> {
    const name = projectId ?? "global";
    let file = this.shelves.get(name);
    if (!file) {
      file = new StateFile(join(this.home, "storage", `${name}.json`), Object.create(null) as Shelf, parseShelf);
      this.shelves.set(name, file);
    }
    return file;
  }

  flush(): void {
    for (const file of [...this.sessions.values(), ...this.shelves.values()]) file.flush();
  }
}

function newFolder(path: string): ProjectFolder {
  return { id: randomUUID(), path, label: basename(path) || path, source: { kind: "local" } };
}

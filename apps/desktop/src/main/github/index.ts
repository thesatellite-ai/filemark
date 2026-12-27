import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { GithubSource, OpenTarget, Project, ProjectFolder } from "../../shared/contract";
import { GITHUB, type GithubLink, isAccount, isOwner, ownerKey, readGithubLink, readNames, readPairs, repoName, writePairs } from "../../shared/githubLink";
import type { GithubAccounts, GithubFolderInfo, GithubJob, GithubJobInfo, GithubState, GithubUpdate, GithubUpdateState } from "../../shared/requests/github";
import type { CommandContext } from "../commands/handlers";
import { openFile } from "../commands/core";
import { unsavedList } from "../edit/actions";
import { UserError } from "../errors";
import { log } from "../log";
import { withoutNotice } from "../review/changes";
import { settingNamed } from "../settings";
import { Accounts } from "./accounts";
import { Git, type Route } from "./git";
import { reach, viaOf, viaText } from "./reach";
import { copy, type Copied, editsIn, type Edits, findRef, hasEdits, inCommit, partOf, prepare, type Progress, refsFor, shortRef, update, type Work } from "./repo";
import { Canceled } from "./run";
import type { CopyRecord } from "./stored";
import { type Tools, usualTools } from "./tools";

/**
 * Folders from GitHub: gets them, keeps them up to date and takes them away.
 * Every copy is one folder in Filemark's data folder, shared by the projects
 * that have the same link. Nothing runs until something is asked.
 */

const FOLDER = "github";
/** Copies being made. Nothing in it is ever used; it is emptied at the start. */
const PARTIAL = ".partial";
const AUTO_UPDATE_MS = 10 * 60_000;
const TELL_MS = 120;
/** Copies brought up to date at the same time. */
const AT_ONCE = 3;
const README = /^readme\.(?:md|mdx|markdown)$/i;

export interface GithubOptions {
  tools?: Tools;
  env?: NodeJS.ProcessEnv;
  base?(host: string): string;
  now?(): number;
}

/** A copy that is there, before a project has it. */
export interface Got {
  path: string;
  label: string;
  source: GithubSource;
  target: OpenTarget;
  /** Call when the project has it, or won't: a copy nobody took goes away. */
  letGo(): Promise<void>;
}

interface Job extends GithubJob {
  project: string;
  link: string;
  account?: string;
  stop: AbortController;
}

export class Github {
  private readonly git: Git;
  private readonly accounts: Accounts;
  private readonly now: () => number;
  private readonly jobs = new Map<string, Job>();
  /** One step at a time for each copy. */
  private readonly lines = new Map<string, Promise<unknown>>();
  /** Copies that were just got and wait for their project. */
  private readonly held = new Map<string, number>();
  private readonly busy = new Set<string>();
  private readonly telling = new Map<string, NodeJS.Timeout>();
  private readonly closing = new AbortController();
  private running = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly c: CommandContext,
    options: GithubOptions = {},
  ) {
    const tools = options.tools ?? usualTools(options.env);
    this.git = new Git({ tools, env: options.env, base: options.base });
    this.accounts = new Accounts(tools, options.env);
    this.now = options.now ?? Date.now;
  }

  private get home(): string {
    return join(this.c.state.home, FOLDER);
  }

  private get settings() {
    return this.c.state.settings.stored.settings.github;
  }

  private get hosts(): string[] {
    return readNames(this.settings.hosts);
  }

  /** At the start of the app: what a crash left half made. */
  clean(): void {
    try {
      rmSync(join(this.home, PARTIAL), { recursive: true, force: true });
    } catch (err) {
      log("warn", "Could not clear unfinished copies from GitHub", err);
    }
  }

  /** The app quits: git stops, and what was half made goes at the next start. */
  close(): void {
    this.closing.abort();
    for (const job of this.jobs.values()) job.stop.abort();
    for (const timer of this.telling.values()) clearTimeout(timer);
  }

  // ── Reading a link ────────────────────────────────────────────────────

  /** Throws a UserError that says what is wrong with it. */
  link(text: string): GithubLink {
    const read = readGithubLink(text, this.hosts);
    if (!read.ok) throw new UserError("invalid", read.problem);
    return read.link;
  }

  /** For the box a link is pasted in. */
  read(text: string): { ok: true; title: string; what: string } | { ok: false; problem: string } {
    const read = readGithubLink(text, this.hosts);
    if (!read.ok) return read;
    const { link } = read;
    const where = link.rest.join("/");
    if (link.kind === "blob") return { ok: true, title: repoName(link), what: `One file: ${where}` };
    if (link.kind === "tree") return { ok: true, title: repoName(link), what: link.rest.length > 1 ? `A folder, or a branch: ${where}` : `Everything on ${where}` };
    return { ok: true, title: repoName(link), what: "The whole repository, on its default branch" };
  }

  /** An SSH link can name a host of ~/.ssh/config; it must lead to GitHub. */
  private async realHost(link: GithubLink, signal?: AbortSignal): Promise<GithubLink> {
    if (link.sshHost === undefined) return link;
    const host = await this.git.sshHost(link.sshHost, signal);
    if (host !== GITHUB && !this.hosts.includes(host)) {
      throw new UserError("invalid", `${link.sshHost} leads to ${host}, which is not GitHub. If it is your company's GitHub, allow it first: filemark settings set github.hosts ${host}`);
    }
    return { ...link, host };
  }

  // ── Getting ───────────────────────────────────────────────────────────

  async get(text: string, o: { account?: string; signal?: AbortSignal; progress?: Progress } = {}): Promise<Got> {
    if (o.account !== undefined && !isAccount(o.account)) throw new UserError("invalid", "This is not the name of a GitHub account.");
    const work: Work = { signal: o.signal ? AbortSignal.any([o.signal, this.closing.signal]) : this.closing.signal, progress: o.progress };
    const partial = join(this.home, PARTIAL, randomUUID());
    try {
      return await this.build(text, o.account, partial, work);
    } catch (err) {
      if (err instanceof Canceled || work.signal!.aborted) throw new UserError("canceled", "Canceled. Nothing was kept.");
      throw err;
    } finally {
      await rm(partial, { recursive: true, force: true }).catch((err: unknown) => log("warn", `Could not remove ${partial}`, err));
    }
  }

  private async build(text: string, account: string | undefined, partial: string, work: Work): Promise<Got> {
    let link = this.link(text);
    work.progress?.(`Looking for ${repoName(link)}`, null);
    await this.git.ready();
    link = await this.realHost(link, work.signal);
    await mkdir(partial, { recursive: true, mode: 0o700 });
    await prepare(this.git, partial, work);
    const { route, refs, head } = await this.reach(partial, { ...link, ssh: link.sshHost }, refsFor(link.rest), { account }, work);
    const found = findRef(link, refs, head);
    const version = { host: link.host, owner: link.owner, repo: link.repo, ref: found.ref, refKind: found.refKind };
    const part = await partOf(this.git, partial, version, route, found.path, work);
    const source: GithubSource = { kind: "github", ...version, ...part, ...(link.sshHost !== undefined && { ssh: link.sshHost }) };
    const key = keyOf(source);
    const letGo = this.hold(key);
    try {
      await this.inLine(key, async () => {
        if (this.isThere(key)) return;
        await this.make(partial, key, source, route, work);
      });
    } catch (err) {
      await letGo();
      throw err;
    }
    return { path: join(this.home, key, ...part.dir.split("/").filter(Boolean)), label: labelOf(source), source, target: link.target ?? {}, letGo };
  }

  private async make(partial: string, key: string, source: GithubSource, route: Route, work: Work): Promise<void> {
    const copied = await copy(this.git, partial, source, route, work);
    if (work.signal?.aborted) throw new Canceled();
    const root = join(this.home, key);
    await mkdir(join(root, ".."), { recursive: true, mode: 0o700 });
    // Left without a record: only an empty or broken folder can be here.
    if (existsSync(root)) await rename(root, join(this.home, PARTIAL, randomUUID()));
    await rename(partial, root);
    this.record(key, copied, route);
  }

  private isThere = (key: string): boolean => existsSync(join(this.home, key, ".git", "HEAD"));

  private async reach(dir: string, r: Pick<GithubSource, "host" | "owner" | "repo" | "ssh">, names: string[], wish: { account?: string; known?: string }, work: Work) {
    const owner = ownerKey(r.host, r.owner);
    const { owners } = this.c.state.github.value;
    const account = wish.account ?? readPairs(this.settings.accounts)[owner];
    const reached = await reach(this.git, this.accounts, dir, r, names, { account, known: wish.known, remembered: owners[owner] }, work.signal);
    if (reached.route.kind === "account" && owners[owner] !== reached.route.name) {
      owners[owner] = reached.route.name;
      this.c.state.github.save();
    }
    return reached;
  }

  private record(key: string, copied: Copied, route: Route): void {
    const at = this.now();
    this.c.state.github.value.copies[key] = { ...copied, updatedAt: at, checkedAt: at, via: viaOf(route), problem: null, edits: 0 };
    this.c.state.github.saveNow();
  }

  /** Puts it in a project. The one it has already is given back. */
  attach(project: Project, got: Got): ProjectFolder {
    return this.c.state.addGithubFolder(project, got);
  }

  // ── One at a time ─────────────────────────────────────────────────────

  private async inLine<T>(key: string, work: () => Promise<T>): Promise<T> {
    const before = this.lines.get(key) ?? Promise.resolve();
    const mine = before.catch(() => {}).then(work);
    this.lines.set(key, mine);
    try {
      return await mine;
    } finally {
      if (this.lines.get(key) === mine) this.lines.delete(key);
    }
  }

  private async limited<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= AT_ONCE) await new Promise<void>((go) => this.waiting.push(go));
    this.running++;
    try {
      return await work();
    } finally {
      this.running--;
      this.waiting.shift()?.();
    }
  }

  private hold(key: string): () => Promise<void> {
    this.held.set(key, (this.held.get(key) ?? 0) + 1);
    let done = false;
    return async () => {
      if (done) return;
      done = true;
      const left = this.held.get(key)! - 1;
      if (left) this.held.set(key, left);
      else this.held.delete(key);
      // Nobody took it: as if it was never asked for.
      if (!this.usedBy(key).length) await this.drop(key, []);
    };
  }

  // ── Projects and their copies ─────────────────────────────────────────

  private keyOfFolder = (folder: ProjectFolder): string | null => (folder.source.kind === "github" ? keyOf(folder.source) : null);

  private usedBy(key: string): { project: Project; folder: ProjectFolder }[] {
    return this.c.state.projects.flatMap((project) => project.folders.filter((f) => this.keyOfFolder(f) === key).map((folder) => ({ project, folder })));
  }

  /** The top of the copy a folder is in, for pictures outside the folder. */
  rootOf(folder: ProjectFolder): string | null {
    const key = this.keyOfFolder(folder);
    return key && join(this.home, key);
  }

  /** Which of these files the repository has, although only a part of it was copied. */
  async inRepository(folder: ProjectFolder, paths: string[]): Promise<Set<string>> {
    const root = this.rootOf(folder);
    if (!root) return new Set();
    const asked = new Map(paths.flatMap((path) => {
      const rel = relative(root, path).split(sep).join("/");
      return rel && !rel.startsWith("..") ? [[rel, path] as const] : [];
    }));
    try {
      const found = await inCommit(this.git, root, [...asked.keys()]);
      return new Set([...found].flatMap((rel) => asked.get(rel) ?? []));
    } catch (err) {
      log("warn", `Could not look into ${root}`, err);
      return new Set();
    }
  }

  /** What an update writes is GitHub's, so it is no change of an agent to look at. */
  private quietly(key: string, write: () => Promise<string[] | "all">): Promise<void> {
    const root = join(this.home, key);
    return withoutNotice(this.c, this.usedBy(key), async () => {
      const wrote = await write();
      return wrote === "all" ? wrote : wrote.map((path) => join(root, path));
    });
  }

  info(project: Project, folder: ProjectFolder): GithubFolderInfo | null {
    const { source } = folder;
    if (source.kind !== "github") return null;
    const key = keyOf(source);
    const r = this.c.state.github.value.copies[key];
    return {
      folderId: folder.id,
      project: project.name,
      repo: repoName(source),
      ref: source.ref,
      refKind: source.refKind,
      dir: source.dir,
      url: pageOf(source),
      path: folder.path,
      commit: r?.commit ? r.commit.slice(0, 7) : null,
      updatedAt: r?.updatedAt || null,
      account: r ? viaText(r.via) : null,
      problem: r?.problem ?? null,
      edits: r?.edits ?? 0,
      busy: this.busy.has(key),
    };
  }

  /** The folder of a project a link is about. A link to the repository itself will do when only one is from there. */
  folderFor(project: Project, text: string): ProjectFolder {
    const link = this.link(text);
    const name = repoName({ ...link, host: link.sshHost === undefined ? link.host : GITHUB }).toLowerCase();
    const of = project.folders.filter((f) => f.source.kind === "github" && repoName(f.source).toLowerCase() === name);
    const at = (s: GithubSource): string => [s.ref, s.dir, s.file].filter(Boolean).join("/");
    const found = link.rest.length ? of.filter((f) => at(f.source as GithubSource) === link.rest.join("/")) : of;
    if (found.length === 1) return found[0]!;
    if (found.length > 1) throw new UserError("ambiguous", `${project.name} has several folders of ${name}. Use the link of one: ${found.map((f) => pageOf(f.source as GithubSource)).join(", ")}`);
    throw new UserError("not_found", `${project.name} has no folder with this link. Its folders from GitHub: filemark github list`);
  }

  folders = (project: Project): GithubFolderInfo[] => project.folders.flatMap((f) => this.info(project, f) ?? []);

  /** With how many files differ from GitHub's version now: one git status of the copy each, nothing is asked of GitHub. */
  async withChanged(infos: GithubFolderInfo[]): Promise<GithubFolderInfo[]> {
    return Promise.all(
      infos.map(async (info) => {
        const project = this.c.state.projects.find((p) => p.name === info.project && p.folders.some((f) => f.id === info.folderId));
        const key = this.keyOfFolder(project?.folders.find((f) => f.id === info.folderId) ?? ({ source: { kind: "local" } } as ProjectFolder));
        if (!key || !this.isThere(key)) return { ...info, changed: null };
        const collisions = this.c.state.github.value.copies[key]?.collisions ?? {};
        const edits = await editsIn(this.git, join(this.home, key), collisions).catch(() => null);
        return { ...info, changed: edits ? edits.files.length : null };
      }),
    );
  }

  state(project: Project): GithubState {
    const jobs = [...this.jobs.values()].filter((j) => j.project === project.id);
    return { folders: this.folders(project), jobs: jobs.map(({ id, title, step, percent, error }) => ({ id, title, step, percent, error })) };
  }

  jobList = (projects: Project[]): GithubJobInfo[] =>
    [...this.jobs.values()].flatMap(({ id, title, step, percent, error, link, project }) => {
      const of = projects.find((p) => p.id === project);
      return of ? [{ id, project: of.name, title, link, step, percent, error }] : [];
    });

  /** Progress comes many times a second; the window needs a few. */
  private tell(projectId: string): void {
    if (this.telling.has(projectId)) return;
    this.telling.set(
      projectId,
      setTimeout(() => {
        this.telling.delete(projectId);
        const project = this.c.state.project(projectId);
        if (project) this.c.windows.forProject(projectId)?.send({ type: "github", state: this.state(project) });
      }, TELL_MS),
    );
  }

  private tellUsers(key: string): void {
    for (const { project } of this.usedBy(key)) this.tell(project.id);
  }

  // ── Jobs of a window ──────────────────────────────────────────────────

  /** Gets a link for a project in the background. Throws at once when the link can't be used. */
  start(project: Project, text: string, account?: string): void {
    const link = this.link(text);
    const job: Job = { id: randomUUID(), project: project.id, title: titleOf(link), link: text, account, step: "Starting", percent: null, error: null, stop: new AbortController() };
    this.jobs.set(job.id, job);
    void this.work(job);
  }

  retry(project: Project, id: string): void {
    const job = this.jobs.get(id);
    if (!job || job.project !== project.id || job.error === null) return;
    Object.assign(job, { error: null, step: "Starting", percent: null, stop: new AbortController() });
    void this.work(job);
  }

  cancel(project: Project, id: string): void {
    const job = this.jobs.get(id);
    if (!job || job.project !== project.id) return;
    job.stop.abort();
    if (job.error !== null) this.jobs.delete(id);
    else job.step = "Stopping";
    this.tell(project.id);
  }

  private async work(job: Job): Promise<void> {
    this.tell(job.project);
    try {
      const progress: Progress = (step, percent) => {
        if (job.stop.signal.aborted) return;
        Object.assign(job, { step, percent });
        this.tell(job.project);
      };
      const got = await this.get(job.link, { account: job.account, signal: job.stop.signal, progress });
      try {
        const project = this.c.state.project(job.project);
        this.jobs.delete(job.id);
        if (project && !job.stop.signal.aborted) await this.show(project, got);
      } finally {
        await got.letGo();
      }
    } catch (err) {
      if (job.stop.signal.aborted) this.jobs.delete(job.id);
      else {
        if (!(err instanceof UserError)) log("error", `Getting ${job.title} failed`, err);
        // Kept, so it can be tried again.
        this.jobs.set(job.id, job);
        Object.assign(job, { error: err instanceof Error ? err.message : String(err), percent: null });
      }
    }
    this.tell(job.project);
  }

  /** The new folder in the project's window, with the file the link was about, or the readme when nothing is open. */
  private async show(project: Project, got: Got): Promise<void> {
    const folder = this.attach(project, got);
    await this.c.windows.projectChanged(project);
    const file = got.source.file ?? (this.c.state.session(project.id).value.tabs.length === 0 ? await readmeIn(folder.path) : undefined);
    if (file === undefined || !this.c.windows.isOpen(project.id)) return;
    try {
      await openFile(this.c, join(folder.path, file), got.target, false, project);
    } catch (err) {
      if (!(err instanceof UserError)) throw err;
      this.c.windows.forProject(project.id)?.send({ type: "message", text: err.message });
    }
  }

  // ── Updating ──────────────────────────────────────────────────────────

  /** A project's window opened: brings its folders up to date, not more than once in ten minutes. */
  opened(project: Project): void {
    if (!project.folders.some((f) => f.source.kind === "github") || !this.settings.autoUpdate) return;
    const { copies } = this.c.state.github.value;
    const due = project.folders.filter((f) => {
      const key = this.keyOfFolder(f);
      return key && this.now() - (copies[key]?.checkedAt ?? 0) >= AUTO_UPDATE_MS;
    });
    for (const folder of due) {
      // The sidebar shows what came of it.
      this.updateFolder(project, folder).catch((err: unknown) => {
        if (!this.closing.signal.aborted) log("warn", `Could not update ${folder.label}`, err);
      });
    }
  }

  update(project: Project, folders: ProjectFolder[], signal?: AbortSignal): Promise<GithubUpdate[]> {
    return Promise.all(folders.map((f) => this.updateFolder(project, f, signal)));
  }

  private async updateFolder(project: Project, folder: ProjectFolder, signal?: AbortSignal): Promise<GithubUpdate> {
    const key = this.keyOfFolder(folder)!;
    const source = folder.source as GithubSource;
    const work: Work = { signal: signal ? AbortSignal.any([signal, this.closing.signal]) : this.closing.signal };
    const { state, message } = await this.inLine(key, () =>
      this.limited(async () => {
        this.busy.add(key);
        this.tellUsers(key);
        try {
          return await this.refresh(key, source, work);
        } finally {
          this.busy.delete(key);
          this.tellUsers(key);
        }
      }),
    );
    return { ...this.info(project, folder)!, state, message };
  }

  private async refresh(key: string, source: GithubSource, work: Work): Promise<{ state: GithubUpdateState; message: string }> {
    const name = repoName(source);
    const dir = join(this.home, key);
    const last = this.c.state.github.value.copies[key];
    const note = (change: Partial<CopyRecord>): void => {
      const { copies } = this.c.state.github.value;
      copies[key] = { ...(copies[key] ?? { ...NOTHING }), checkedAt: this.now(), ...change };
      this.c.state.github.saveNow();
    };
    try {
      if (!this.isThere(key)) return await this.again(key, source, work);
      const record = last ?? NOTHING;
      if (source.refKind === "commit" && record.pictures) {
        note({ problem: null });
        return { state: "fixed", message: `${name} is shown at one commit, which never changes.` };
      }
      const ref = refName(source);
      const { route, refs } = await this.reach(dir, source, ref ? [ref] : [], { known: record.via }, work);
      const remote = ref ? refs.get(ref) : source.ref;
      if (!remote) throw new UserError("not_found", `${name} has no ${source.refKind} ${source.ref} any more. The files stay as they were.`);
      const result = await update(this.git, dir, source, route, remote, record, () => this.typedIn(key), { ...work, writing: (write) => this.quietly(key, write) });
      if (result.state === "edited") {
        const message = editedText(result.edits);
        note({ edits: Math.max(result.edits.files.length, 1), problem: message, via: viaOf(route) });
        return { state: "edited", message };
      }
      note({ ...result.copied, updatedAt: this.now(), via: viaOf(route), problem: null, edits: 0 });
      // Nothing new came: files changed here since are said, not hidden behind "up to date".
      const here = result.state === "current" ? (await editsIn(this.git, dir, result.copied.collisions).catch(() => null))?.files.length ?? 0 : 0;
      const differ = here ? `; ${here === 1 ? "1 file here differs" : `${here} files here differ`} from it, changed here` : "";
      return { state: result.state, message: result.state === "updated" ? `${name} was updated.` : `${name} is up to date with GitHub${differ}.` };
    } catch (err) {
      if (err instanceof Canceled || work.signal?.aborted) throw new UserError("canceled", "Canceled. The files stay as they were.");
      if (!(err instanceof UserError)) log("error", `Updating ${name} failed`, err);
      const problem = err instanceof Error ? err.message : String(err);
      note({ problem, edits: 0 });
      return { state: "failed", message: problem };
    }
  }

  /** The copy was deleted by hand: it is made once more. */
  private async again(key: string, source: GithubSource, work: Work): Promise<{ state: GithubUpdateState; message: string }> {
    const partial = join(this.home, PARTIAL, randomUUID());
    try {
      await mkdir(partial, { recursive: true, mode: 0o700 });
      await prepare(this.git, partial, work);
      const { route } = await this.reach(partial, source, [], {}, work);
      await this.quietly(key, async () => {
        await this.make(partial, key, source, route, work);
        return "all";
      });
    } finally {
      await rm(partial, { recursive: true, force: true });
    }
    for (const { project } of this.usedBy(key)) await this.c.windows.projectChanged(project);
    return { state: "updated", message: `The files of ${repoName(source)} were gone and are here again.` };
  }

  /** Files of a copy with text in a window that is not saved. */
  private typedIn(key: string): string[] {
    const root = join(this.home, key);
    return this.usedBy(key).flatMap(({ project, folder }) =>
      unsavedList(this.c, project).filter((u) => u.file.folderId === folder.id).map((u) => relative(root, join(folder.path, ...u.file.relPath.split("/"))).split(sep).join("/")),
    );
  }

  // ── Taking away ───────────────────────────────────────────────────────

  /**
   * Call before folders leave a project, and what it gives back after: it
   * deletes the copies nobody uses any more, and says which it kept and why.
   */
  leaving(folders: ProjectFolder[]): () => Promise<string | null> {
    // Now, because the unsaved text goes with the folder.
    const typed = new Map(folders.flatMap((f) => {
      const key = this.keyOfFolder(f);
      return key ? [[key, this.typedIn(key)] as const] : [];
    }));
    return async () => {
      const kept: string[] = [];
      for (const [key, texts] of typed) {
        const why = await this.drop(key, texts);
        if (why) kept.push(why);
      }
      return kept.length ? kept.join("\n") : null;
    };
  }

  /** Deletes a copy when that loses nothing. Says why when it stays although no project has it. */
  private async drop(key: string, typed: string[]): Promise<string | null> {
    return this.inLine(key, async () => {
      if (this.held.has(key) || this.usedBy(key).length) return null;
      const dir = join(this.home, key);
      const { copies } = this.c.state.github.value;
      if (this.isThere(key)) {
        try {
          const edits = await editsIn(this.git, dir, copies[key]?.collisions ?? {}, typed);
          if (hasEdits(edits)) return `${countText(edits)} in the copy from GitHub, so it was kept: ${dir}`;
        } catch (err) {
          log("warn", `Could not check ${dir}`, err);
          return `Filemark could not check the copy from GitHub for changes of yours, so it was kept: ${dir}`;
        }
        // Checked: away first, so nothing half deleted can be found.
        const gone = join(this.home, PARTIAL, randomUUID());
        await mkdir(join(this.home, PARTIAL), { recursive: true, mode: 0o700 });
        await rename(dir, gone);
        await rm(gone, { recursive: true, force: true }).catch((err: unknown) => log("warn", `Could not remove ${gone}`, err));
        await this.removeEmpty(join(dir, ".."));
      }
      delete copies[key];
      this.c.state.github.saveNow();
      return null;
    });
  }

  /** The folders of the repository and its owner, once nothing is in them. */
  private async removeEmpty(dir: string): Promise<void> {
    for (let at = dir; at.startsWith(`${this.home}${sep}`); at = join(at, "..")) {
      try {
        if (readdirSync(at).some((name) => name !== ".DS_Store")) return;
        await rm(at, { recursive: true, force: true });
      } catch {
        return;
      }
    }
  }

  // ── Accounts ──────────────────────────────────────────────────────────

  async accountList(signal?: AbortSignal): Promise<GithubAccounts> {
    const hosts: GithubAccounts["hosts"] = [];
    let problem: string | null = null;
    for (const host of [GITHUB, ...this.hosts]) {
      const found = await this.accounts.list(host, signal);
      hosts.push({ host, accounts: found.accounts });
      problem ??= found.problem;
    }
    return { hosts, chosen: { ...readPairs(this.settings.accounts) }, remembered: { ...this.c.state.github.value.owners }, problem };
  }

  async use(owner: string, account: string): Promise<void> {
    const key = ownerOf(owner);
    if (!isAccount(account)) throw new UserError("invalid", `"${account}" is not the name of a GitHub account.`);
    await this.choose({ ...readPairs(this.settings.accounts), [key]: account });
  }

  /** The account set for an owner and the one that worked: the next time every account is tried again. */
  async forget(owner: string): Promise<boolean> {
    const key = ownerOf(owner);
    const { [key]: chosen, ...rest } = readPairs(this.settings.accounts);
    const { owners } = this.c.state.github.value;
    const known = owners[key];
    if (known !== undefined) {
      delete owners[key];
      this.c.state.github.saveNow();
    }
    if (chosen !== undefined) await this.choose(rest);
    return chosen !== undefined || known !== undefined;
  }

  private choose(pairs: Record<string, string>): Promise<void> {
    return this.c.state.settings.write(new Map([[settingNamed("github.accounts"), writePairs(pairs)]]));
  }
}

const NOTHING: CopyRecord = { commit: "", collisions: {}, pictures: true, updatedAt: 0, checkedAt: 0, via: "", problem: null, edits: 0 };

function ownerOf(text: string): string {
  const owner = text.trim().toLowerCase();
  if (!isOwner(owner)) throw new UserError("invalid", `"${text}" is not an owner on GitHub. An owner is the first name in a link: github.com/OWNER/REPO. For another host: HOST/OWNER`);
  return owner.startsWith(`${GITHUB}/`) ? owner.slice(GITHUB.length + 1) : owner;
}

const refName = (s: GithubSource): string | null => (s.refKind === "commit" ? null : `refs/${s.refKind === "tag" ? "tags" : "heads"}/${s.ref}`);

/** Its place in the github folder. The same link gives the same copy, whatever its capitals. */
export function keyOf(s: GithubSource): string {
  const id = createHash("sha256").update(JSON.stringify([s.ref, s.refKind, s.dir, s.file ?? ""])).digest("hex").slice(0, 10);
  const words = shortRef(s).toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/^[-.]+/, "").slice(0, 40);
  return [s.host, s.owner.toLowerCase(), s.repo.toLowerCase(), `${words}-${id}`].join("/");
}

/** Its name in the sidebar: "guides", or "guides/docs" for a folder in it. */
const labelOf = (s: GithubSource): string => [s.repo, s.dir].filter(Boolean).join("/");

const titleOf = (l: GithubLink): string => [repoName(l), l.rest.join("/")].filter(Boolean).join(" · ");

function pageOf(s: GithubSource): string {
  const path = [s.dir, s.file].filter(Boolean).join("/");
  const tail = [s.ref, path].filter(Boolean).join("/").split("/").map(encodeURIComponent).join("/");
  return `https://${s.host}/${s.owner}/${s.repo}/${s.file ? "blob" : "tree"}/${tail}`;
}

const countText = (e: Edits): string => {
  const n = e.files.length;
  if (n === 0) return "There are commits, branches or stashes of yours";
  const names = e.files.slice(0, 3).join(", ");
  return `${n === 1 ? "One file was" : `${n} files were`} changed (${names}${n > 3 ? ", …" : ""})`;
};

const editedText = (e: Edits): string => `${countText(e)} in this copy, so it was not updated. Your changes are kept; undo them, or copy them somewhere else, to get updates again.`;

async function readmeIn(dir: string): Promise<string | undefined> {
  return (await readdir(dir).catch(() => [] as string[])).find((name) => README.test(name));
}

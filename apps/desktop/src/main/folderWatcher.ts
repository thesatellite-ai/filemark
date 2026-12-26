import { type FSWatcher, watch } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { FileChange, FileEntry, FolderSnapshot, ProjectFolder } from "../shared/contract";
import { isNoiseDir, isRenderable } from "./fileRules";
import { statFile, walkFolder, type Walk, type WalkedFile } from "./files";
import { log } from "./log";

const SETTLE_MS = 120;
/** Under a constant stream of changes, still report this often. */
const MAX_WAIT_MS = 1000;
/** How often to check that the folder itself is still there. */
const ROOT_CHECK_MS = 2000;
/** macOS can drop events, seen right after a folder came back. So look at
 *  everything again this long after watching starts. */
const RECHECK_MS = [1500, 5000];

/** Keeps the file list of one folder current and reports what changed. */
export class FolderWatcher {
  private files = new Map<string, WalkedFile>();
  private links = "";
  private missing = false;
  private rootKey = "";
  private watchers: FSWatcher[] = [];
  private rootTimer: NodeJS.Timeout | null = null;
  private settleTimer: NodeJS.Timeout | null = null;
  private recheckTimers: NodeJS.Timeout[] = [];
  private firstEventAt = 0;
  /** Paths to check. Null means "look at everything". */
  private pending: Set<string> | null = new Set();
  private work: Promise<void> = Promise.resolve();
  private closed = false;
  readonly ready: Promise<void>;

  constructor(
    readonly folder: ProjectFolder,
    private readonly onChange: (changes: FileChange[]) => void,
  ) {
    this.ready = this.enqueue(async () => {
      await this.checkRoot();
    });
    this.rootTimer = setInterval(() => void this.enqueue(() => this.checkRoot()), ROOT_CHECK_MS);
  }

  snapshot(): FolderSnapshot {
    const files: FileEntry[] = [...this.files.values()]
      .map(({ ctimeMs: _ctimeMs, ...file }) => file)
      .sort((a, b) => a.relPath.localeCompare(b.relPath, "en", { numeric: true }));
    return { folder: this.folder, missing: this.missing, files };
  }

  /** Catch anything the system did not report. Returns how many files changed. */
  async recheck(): Promise<number> {
    let changed = 0;
    await this.enqueue(async () => {
      if (!this.missing) changed = await this.rescan();
    });
    return changed;
  }

  /** For a folder that came back, this doesn't wait for the next check. */
  async rescanNow(): Promise<number> {
    await this.enqueue(() => this.checkRoot());
    return this.recheck();
  }

  close(): void {
    this.closed = true;
    if (this.rootTimer) clearInterval(this.rootTimer);
    if (this.settleTimer) clearTimeout(this.settleTimer);
    this.stopWatching();
  }

  /** One job at a time, so two scans never write over each other. */
  private enqueue(job: () => Promise<void>): Promise<void> {
    this.work = this.work.then(async () => {
      if (this.closed) return;
      try {
        await job();
      } catch (err) {
        log("error", `Watching ${this.folder.path} failed`, err);
      }
    });
    return this.work;
  }

  private stopWatching(): void {
    this.recheckTimers.splice(0).forEach(clearTimeout);
    for (const w of this.watchers) w.close();
    this.watchers = [];
  }

  /** Notices the folder going away, coming back, or being swapped. */
  private async checkRoot(): Promise<void> {
    let key = "";
    try {
      const [s, real] = await Promise.all([stat(this.folder.path), realpath(this.folder.path)]);
      if (s.isDirectory()) key = `${s.dev}:${s.ino}:${real}`;
    } catch {
      /* not there */
    }
    const first = this.rootKey === "" && !this.missing;
    if (key === this.rootKey && !first) return;
    this.rootKey = key;
    this.stopWatching();
    this.links = "";
    if (key === "") {
      // The files are unreachable, not deleted, so no "removed" is reported:
      // tabs must survive a drive that is unplugged for a minute.
      this.missing = true;
      this.files.clear();
      this.onChange([]);
      return;
    }
    const wasMissing = this.missing;
    this.missing = false;
    await this.rescan(first ? "never" : wasMissing ? "always" : "changes");
  }

  /** The first scan stays quiet: its result is in the snapshot a window boots with. */
  private async rescan(report: "changes" | "always" | "never" = "changes"): Promise<number> {
    let walk: Walk;
    try {
      if (this.watchers.length === 0) this.startWatching([]);
      walk = await walkFolder(this.folder);
      const links = JSON.stringify(walk.links.map((l) => [l.relPath, l.realPath]).sort());
      if (links !== this.links) {
        // Watch the linked places first, then look again, so an edit made in
        // between is not lost.
        this.links = links;
        this.stopWatching();
        this.startWatching(walk.links);
        walk = await walkFolder(this.folder);
      }
    } catch {
      // Gone in the middle of the scan. The root check settles it.
      return 0;
    }
    if (this.closed) return 0;
    const changes: FileChange[] = [];
    for (const [relPath, file] of walk.files) {
      const old = this.files.get(relPath);
      if (!old) changes.push({ folderId: this.folder.id, relPath, type: "added" });
      else if (differs(old, file)) changes.push({ folderId: this.folder.id, relPath, type: "changed" });
    }
    for (const relPath of this.files.keys()) {
      if (!walk.files.has(relPath)) changes.push({ folderId: this.folder.id, relPath, type: "removed" });
    }
    this.files = walk.files;
    if (report === "always" || (report === "changes" && changes.length)) this.onChange(changes);
    return changes.length;
  }

  private startWatching(links: Walk["links"]): void {
    this.recheckTimers.push(...RECHECK_MS.map((ms) => setTimeout(() => void this.recheck(), ms)));
    this.watch(this.folder.path, true, "");
    for (const link of links) {
      if (link.kind === "dir") this.watch(link.realPath, true, link.relPath);
      // The parent, not the file: an editor that saves by replacing the file
      // would leave a watcher on the old, deleted one.
      else this.watch(dirname(link.realPath), false, link.relPath, basename(link.realPath));
    }
  }

  private watch(path: string, recursive: boolean, prefix: string, onlyName?: string): void {
    try {
      const watcher = watch(path, { recursive }, (_event, name) => {
        if (name === null) this.changed(null);
        else if (onlyName === undefined) this.changed(prefix ? `${prefix}/${name}` : name);
        else if (name === onlyName) this.changed(prefix);
      });
      watcher.on("error", (err) => log("warn", `Watcher error on ${path}`, err));
      this.watchers.push(watcher);
    } catch (err) {
      log("warn", `Could not watch ${path}`, err);
    }
  }

  private changed(relPath: string | null): void {
    if (this.closed) return;
    if (relPath === null) this.pending = null;
    else {
      if (relPath.split("/").some(isNoiseDir)) return;
      this.pending?.add(relPath);
    }
    const now = Date.now();
    this.firstEventAt ||= now;
    if (this.settleTimer) clearTimeout(this.settleTimer);
    const wait = Math.max(0, Math.min(SETTLE_MS, this.firstEventAt + MAX_WAIT_MS - now));
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null;
      this.firstEventAt = 0;
      const paths = this.pending;
      this.pending = new Set();
      void this.enqueue(() => this.apply(paths));
    }, wait);
  }

  /** Edits to known files are checked one by one; anything that can change the
   *  list of files leads to a fresh scan. */
  private async apply(paths: Set<string> | null): Promise<void> {
    if (this.missing) return;
    if (paths === null) return void (await this.rescan());
    const changes: FileChange[] = [];
    for (const relPath of paths) {
      const path = join(this.folder.path, relPath);
      const old = this.files.get(relPath);
      if (old) {
        const now = await statFile(this.folder, path, relPath);
        if (!now) return void (await this.rescan());
        if (differs(old, now)) {
          this.files.set(relPath, now);
          changes.push({ folderId: this.folder.id, relPath, type: "changed" });
        }
      } else if (await this.canAffectList(path, relPath)) {
        // Report these now: the scan compares against the updated list.
        if (changes.length) this.onChange(changes);
        return void (await this.rescan());
      }
    }
    if (changes.length) this.onChange(changes);
  }

  private async canAffectList(path: string, relPath: string): Promise<boolean> {
    if (isRenderable(basename(relPath))) return true;
    try {
      return (await stat(path)).isDirectory();
    } catch {
      const below = `${relPath}/`;
      for (const known of this.files.keys()) if (known.startsWith(below)) return true;
      return false;
    }
  }
}

const differs = (a: WalkedFile, b: WalkedFile): boolean =>
  a.size !== b.size || a.mtimeMs !== b.mtimeMs || a.ctimeMs !== b.ctimeMs;

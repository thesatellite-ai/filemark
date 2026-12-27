import { closeSync, copyFileSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { log } from "./log";

const WRITE_DELAY_MS = 200;

/** Reads a parsed file. Parts it can't use are named through `skip` and
 *  left out; null means nothing in it can be used. */
export type ReadState<T> = (raw: unknown, skip: (what: string) => void) => T | null;

/**
 * What went wrong reading state files in this run, in plain words, for the
 * person: the window shows it once and the filemark command prints it.
 */
export const stateNotes: string[] = [];

/**
 * One JSON file on disk with its value in memory.
 *
 * Writes go to a temp file that is then renamed, so a crash leaves either the
 * old or the new content. A file that can't be understood is moved aside with
 * a warning and never overwritten. When only parts of it can't be read (an
 * entry from a newer version), the rest is used and the original is copied
 * aside first.
 */
export class StateFile<T> {
  value: T;
  private timer: NodeJS.Timeout | null = null;

  /** `write` gives what goes on disk, when that is more than `value`. */
  constructor(
    readonly path: string,
    fallback: T,
    parse: ReadState<T>,
    private readonly write: (value: T) => unknown = (value) => value,
    /** Only reads: a file it can't use is reported, never moved or copied,
     *  and a save is an error. For the filemark command with the app closed. */
    private readonly readOnly = false,
  ) {
    this.value = this.load(fallback, parse);
  }

  private load(fallback: T, parse: ReadState<T>): T {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch (err) {
      // Only "no such file" means a fresh start. Anything else (permissions,
      // disk error) must surface, or the next save would replace good data.
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw err;
    }
    const skipped: string[] = [];
    let value: T | null = null;
    try {
      value = parse(JSON.parse(text), (what) => skipped.push(what));
    } catch {
      /* handled below, same as a wrong shape */
    }
    if (value === null && this.readOnly) {
      this.note(`Filemark could not read ${this.path}. Start Filemark to have it put aside.`);
      return fallback;
    }
    if (value === null) {
      const aside = `${this.path}.corrupt-${Date.now()}`;
      renameSync(this.path, aside);
      this.note(`Filemark could not read ${this.path} and started it fresh. The old file is kept as ${aside}.`);
      return fallback;
    }
    if (skipped.length && this.readOnly) this.note(`Filemark could not read ${skipped.join(", ")} in ${this.path}, maybe made by a newer version. It is left out here.`);
    else if (skipped.length) this.keepCopy(skipped, parse);
    return value;
  }

  /** Once per set of skipped parts: the same parts left out again at the next
   *  start are not copied or reported again. */
  private keepCopy(skipped: string[], parse: ReadState<T>): void {
    const dir = dirname(this.path);
    const prefix = `${basename(this.path)}.skipped-`;
    const skipsOf = (name: string): string => {
      const found: string[] = [];
      try {
        parse(JSON.parse(readFileSync(join(dir, name), "utf8")), (what) => found.push(what));
      } catch {
        /* a copy we can't read is not the same */
      }
      return found.join("\n");
    };
    const known = readdirSync(dir).some((name) => name.startsWith(prefix) && skipsOf(name) === skipped.join("\n"));
    if (known) return log("warn", `Still leaving out ${skipped.join(", ")} in ${this.path}.`);
    const copy = `${this.path}.skipped-${Date.now()}`;
    copyFileSync(this.path, copy);
    this.note(`Filemark could not read ${skipped.join(", ")} in ${this.path}, maybe made by a newer version. It is left out here and kept in the file. A copy of the file is at ${copy}.`);
  }

  private note(text: string): void {
    log("warn", text);
    stateNotes.push(text);
  }

  private mayWrite(): void {
    if (this.readOnly) throw new Error(`A command that only reads tried to change ${this.path}.`);
  }

  /** Save soon. Repeated calls within the delay become one write. */
  save(): void {
    this.mayWrite();
    this.timer ??= setTimeout(() => {
      try {
        this.flush();
      } catch (err) {
        log("error", `Could not save ${this.path}`, err);
      }
    }, WRITE_DELAY_MS);
  }

  /** Write now if a save is waiting. */
  flush(): void {
    if (!this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.saveNow();
  }

  saveNow(): void {
    this.mayWrite();
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.tmp-${process.pid}`;
    const fd = openSync(temp, "w", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(this.write(this.value), null, 2));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, this.path);
  }

  remove(): void {
    this.mayWrite();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    rmSync(this.path, { force: true });
  }
}

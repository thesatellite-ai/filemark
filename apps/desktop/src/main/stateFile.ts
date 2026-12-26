import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { log } from "./log";

const WRITE_DELAY_MS = 200;

/**
 * One JSON file on disk with its value in memory.
 *
 * Writes go to a temp file that is then renamed, so a crash leaves either the
 * old or the new content. A file that can't be understood is moved aside with
 * a warning and never overwritten.
 */
export class StateFile<T> {
  value: T;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    readonly path: string,
    fallback: T,
    parse: (raw: unknown) => T | null,
  ) {
    this.value = this.load(fallback, parse);
  }

  private load(fallback: T, parse: (raw: unknown) => T | null): T {
    let text: string;
    try {
      text = readFileSync(this.path, "utf8");
    } catch (err) {
      // Only "no such file" means a fresh start. Anything else (permissions,
      // disk error) must surface, or the next save would replace good data.
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
      throw err;
    }
    try {
      const value = parse(JSON.parse(text));
      if (value !== null) return value;
    } catch {
      /* handled below, same as a wrong shape */
    }
    const aside = `${this.path}.corrupt-${Date.now()}`;
    renameSync(this.path, aside);
    log("warn", `Could not read ${this.path}. Kept it as ${aside} and started fresh.`);
    return fallback;
  }

  /** Save soon. Repeated calls within the delay become one write. */
  save(): void {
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
    mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
    const temp = `${this.path}.tmp-${process.pid}`;
    const fd = openSync(temp, "w", 0o600);
    try {
      writeFileSync(fd, JSON.stringify(this.value, null, 2));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, this.path);
  }

  remove(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    rmSync(this.path, { force: true });
  }
}

import { appendFileSync } from "node:fs";

let logPath: string | null = null;
let toConsole = true;

/** The filemark command keeps the console for its answer. */
export function setLogConsole(on: boolean): void {
  toConsole = on;
}

export function setLogPath(path: string): void {
  logPath = path;
}

/** Console plus a file, because a packaged app has no visible console. */
export function log(level: "info" | "warn" | "error", message: string, cause?: unknown): void {
  const detail = cause === undefined ? "" : ` ${cause instanceof Error ? (cause.stack ?? cause.message) : String(cause)}`;
  const line = `${new Date().toISOString()} ${level} ${message}${detail}`;
  if (toConsole) console[level](line);
  if (!logPath) return;
  try {
    appendFileSync(logPath, `${line}\n`);
  } catch {
    /* logging must never take the app down */
  }
}

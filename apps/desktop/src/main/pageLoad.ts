import type { BrowserWindow } from "electron";
import { log } from "./log";
import { APP_URL, PROBLEM_URL } from "./rendererProtocol";

const RETRIES = 3;
const RETRY_DELAY_MS = 300;
/** Time for the page's own code to start. A page can load "fine" and still stay
 *  empty, for example when its scripts are missing. */
const START_TIMEOUT_MS = 15_000;
/** The same, once everything the page needs has loaded. */
const START_AFTER_LOAD_MS = 3000;
/** Two crashes within this time mean that reloading does not help. */
const CRASH_LOOP_MS = 10_000;
/** Chromium's net error for a load that was stopped or replaced. */
const ERR_ABORTED = -3;

/**
 * Loads the window's page and makes sure it really runs. Whatever goes wrong,
 * it tries again a few times and then says so in the window.
 */
export class PageLoad {
  /** `idle` once an attempt is settled, so one failure counts once. */
  private state: "waiting" | "idle" = "idle";
  private failures = 0;
  private crashedAt = 0;
  private closing = false;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly browser: BrowserWindow) {
    const contents = browser.webContents;
    browser.on("close", () => (this.closing = true));
    browser.on("closed", () => this.clearTimer());
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument && details.url.startsWith(APP_URL)) this.wait();
    });
    contents.on("did-navigate", (_event, url, status) => {
      if (url.startsWith(APP_URL) && status >= 400) this.failed(`status ${status}`);
    });
    contents.on("did-finish-load", () => {
      if (this.state === "waiting") this.startTimer(START_AFTER_LOAD_MS);
    });
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      // Aborted: a newer load took over, and that one is watched. Electron
      // gives its code with an empty description.
      if (isMainFrame && code !== ERR_ABORTED) this.failed(`${description} (${code})`);
    });
    contents.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit" || this.closing) return;
      const now = Date.now();
      const looping = now - this.crashedAt < CRASH_LOOP_MS;
      this.crashedAt = now;
      log("error", `The window's page stopped: ${details.reason}`);
      if (looping) this.showProblem();
      else this.load();
    });
  }

  load(): void {
    this.wait();
    this.browser.loadURL(APP_URL).catch((err: Error & { code?: string }) => {
      // Aborted means a newer load took over; that one is being watched.
      if (err.code !== "ERR_ABORTED") this.failed(err.message);
    });
  }

  /** The page's code runs and has asked for its content. */
  started(): void {
    this.state = "idle";
    this.failures = 0;
    this.clearTimer();
  }

  private wait(): void {
    this.state = "waiting";
    this.startTimer(START_TIMEOUT_MS);
  }

  private startTimer(ms: number): void {
    this.clearTimer();
    this.timer = setTimeout(() => this.failed("the page did not start in time"), ms);
  }

  private failed(reason: string): void {
    if (this.closing || this.state !== "waiting") return;
    this.state = "idle";
    this.clearTimer();
    this.failures += 1;
    log("error", `Could not load the window (attempt ${this.failures}): ${reason}`);
    if (this.failures > RETRIES) this.showProblem();
    else this.timer = setTimeout(() => this.load(), RETRY_DELAY_MS * this.failures);
  }

  private showProblem(): void {
    this.state = "idle";
    this.failures = 0;
    this.clearTimer();
    this.browser.loadURL(PROBLEM_URL).catch((err: unknown) => log("error", "Could not show the error page", err));
  }

  private clearTimer(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

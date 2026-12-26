import { app, BrowserWindow } from "electron";
import { spawn } from "node:child_process";
import { log } from "./log";
import { headless, record, recentOutside } from "./screen";

/** The exit code of a hidden app that had a window on screen. */
export const ON_SCREEN_EXIT = 97;

/**
 * Asks the Mac every 100 ms for this process's windows that are on screen
 * (osascript, JavaScript for Automation: built into macOS, needs no
 * permission for this). It prints the first one it finds as a JSON line. If
 * the app is still there a second later, it ends it, in case the app hangs.
 */
export const SCREEN_WATCH = `
ObjC.import("CoreGraphics");
ObjC.import("unistd");
ObjC.import("signal");
function run(argv) {
  const pid = Number(argv[0]);
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  for (;;) {
    // The app started this watcher: once it is gone, so is the watcher.
    if ($.getppid() !== pid) return "";
    const list = ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0));
    const ours = [];
    for (let i = 0; i < list.count; i++) {
      const w = list.objectAtIndex(i);
      if (ObjC.unwrap(w.objectForKey("kCGWindowOwnerPID")) !== pid) continue;
      ours.push({ layer: ObjC.unwrap(w.objectForKey("kCGWindowLayer")), bounds: ObjC.deepUnwrap(w.objectForKey("kCGWindowBounds")), name: ObjC.unwrap(w.objectForKey("kCGWindowName")) || "" });
    }
    if (ours.length) {
      out.writeData($(JSON.stringify(ours) + "\\n").dataUsingEncoding($.NSUTF8StringEncoding));
      delay(1);
      if ($.getppid() === pid) $.kill(pid, 9);
      return "";
    }
    delay(0.1);
  }
}`;

/**
 * A hidden (test) app must never put a window on the Mac's screen. While it
 * runs headless, any window of this process that shows up on screen, whatever
 * made it (a menu, a picker, a tooltip, a window), is logged with what is
 * known about it, and the app quits at once. Without the watcher it does not
 * run at all: nothing would stop a window.
 */
export function guardScreen(): void {
  if (!headless || process.platform !== "darwin") return;
  let quitting = false;
  const stop = (why: string): void => {
    if (quitting) return;
    quitting = true;
    log("error", why);
    record("on-screen", why);
    app.exit(ON_SCREEN_EXIT);
  };
  const watcher = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCREEN_WATCH, String(process.pid)], { stdio: ["ignore", "pipe", "pipe"] });
  let seen = "";
  watcher.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    seen += chunk;
    // Only a list of windows; anything else is the watcher ending (see "exit").
    if (!seen.includes("\n") || !seen.trimStart().startsWith("[")) return;
    const ours = BrowserWindow.getAllWindows().map((w) => `${w.getTitle() || "untitled"} visible=${w.isVisible()} ${JSON.stringify(w.getBounds())}`);
    stop(`A window of the hidden app came on screen, so it quits: ${seen.trim()}. Its own windows: ${ours.join("; ") || "none"}. Last recorded: ${recentOutside.join("; ") || "nothing"}`);
  });
  watcher.stderr.setEncoding("utf8").on("data", (text: string) => log("warn", `screen guard: ${text.trim()}`));
  watcher.on("error", (err) => stop(`The screen guard could not start (${err.message}), so the hidden app quits`));
  watcher.on("exit", (code) => stop(`The screen guard stopped (code ${code}), so the hidden app quits`));
  app.on("will-quit", () => {
    quitting = true;
    watcher.kill();
  });
}


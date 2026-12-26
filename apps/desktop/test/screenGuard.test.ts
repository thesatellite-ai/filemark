import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { SCREEN_WATCH } from "../src/main/screenGuard";

// The watcher of a hidden app: it runs as long as the app that started it, says
// nothing while none of the app's windows is on screen, and ends with the app.
// (A window on screen is the one thing a test may not make; the listing it
// uses is the same CGWindowList call the proof runs check with.)

const watch = (pid: number) => {
  const child = spawn("/usr/bin/osascript", ["-l", "JavaScript", "-e", SCREEN_WATCH, String(pid)]);
  let out = "";
  child.stdout.on("data", (d: Buffer) => (out += String(d)));
  child.stderr.on("data", (d: Buffer) => (out += String(d)));
  return { child, out: () => out };
};

test("keeps watching quietly while its app runs and has no window on screen", { skip: process.platform !== "darwin" }, async () => {
  const w = watch(process.pid);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(w.child.exitCode, null);
  assert.equal(w.out(), "");
  w.child.kill();
});

test("ends once its app is gone", { skip: process.platform !== "darwin" }, async () => {
  const w = watch(1);
  const code = await new Promise((r) => w.child.on("exit", r));
  assert.equal(code, 0);
  assert.equal(w.out().trim(), "");
});

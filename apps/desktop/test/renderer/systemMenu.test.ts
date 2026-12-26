import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: {}, clipboard: {}, dialog: {}, ipcMain: {}, shell: {}, systemPreferences: {}, webContents: {} }));

// A key the page leaves alone goes to the app menu. An event without
// characters (as CDP sends ⌘ keys) matched the first item without a key,
// About, and macOS drew its panel. A hidden app's About and the other
// items macOS carries out itself only write down that they were chosen.
it("a hidden app records About, full screen and the Window menu instead of doing them", async () => {
  const home = mkdtempSync(join(tmpdir(), "filemark-menu-"));
  vi.stubEnv("FILEMARK_HEADLESS", "1");
  vi.stubEnv("FILEMARK_HOME", home);
  const { systemItem, windowMenu } = await import("../../src/main/screen");
  const about = systemItem("about", "About Filemark");
  expect(about.role).toBeUndefined();
  (about.click as () => void)();
  expect(systemItem("togglefullscreen", "Toggle Full Screen", "Ctrl+Cmd+F")).toMatchObject({ accelerator: "Ctrl+Cmd+F" });
  const window = windowMenu();
  expect(window.role).toBeUndefined();
  expect((window.submenu as { role?: string }[]).every((i) => i.role === undefined)).toBe(true);
  const records = readFileSync(join(home, "outside.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { action: string; value: string });
  expect(records.map((r) => [r.action, r.value])).toEqual([["menu", "about"]]);
  vi.unstubAllEnvs();
});

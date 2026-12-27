import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { Notice } from "../../src/renderer/src/Notice";
import { loadSettingsFile } from "../../src/renderer/src/settingsFile";
import { tellWhatIsNew } from "../../src/renderer/src/whatsNew";
import { useWindow } from "../../src/renderer/src/windowState";

const TAKEN = "Taken into settings.jsonc from Filemark 0.1.1, used after the move: editor.word-wrap.";

afterEach(() => {
  vi.useRealTimers();
  useWindow.getState().dismissNotice();
});

// At the start after an update both are said at once: the note about the
// values taken into settings.jsonc and the line about new features. One slot
// used to show only the later one.
it("shows the settings.jsonc note and the new-features line together", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(window.filemarkDesktop, {
    settingsFile: vi.fn(async () => ({ path: "/home/settings.jsonc", schema: {}, check: { path: "/home/settings.jsonc", ok: true, errors: [], warnings: [], notes: [TAKEN] } })),
    storageGet: vi.fn(async () => "0.0.1"),
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(Notice)));
  await act(async () => {
    await loadSettingsFile();
    await tellWhatIsNew("99.0.0");
  });
  const shown = [...host.querySelectorAll('[role="status"]')].map((n) => n.textContent ?? "");
  expect(shown).toHaveLength(2);
  expect(shown[0]).toBe(TAKEN);
  expect(shown[1]).toMatch(/Filemark 99\.0\.0 has \d+ new features?/);
  await act(async () => root.unmount());
});

it("closes each message on its own, and says the same words only once", () => {
  vi.useFakeTimers();
  const { notify } = useWindow.getState();
  notify("First.");
  vi.advanceTimersByTime(3000);
  notify("Second.");
  notify("Second.");
  expect(useWindow.getState().notices.map((n) => n.text)).toEqual(["First.", "Second."]);
  vi.advanceTimersByTime(3000);
  expect(useWindow.getState().notices.map((n) => n.text)).toEqual(["Second."]);
  expect(useWindow.getState().notice).toBe("Second.");
  vi.advanceTimersByTime(3000);
  expect(useWindow.getState().notices).toEqual([]);
  expect(useWindow.getState().notice).toBeNull();
});

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { allCommands } from "../../src/cli/commands";
import { commandData } from "../../src/cli/help";
import { HelpPage } from "../../src/renderer/src/HelpPage";
import { FEATURES } from "../../src/shared/features";

// Every entry of the catalogue is drawn on the full Help page, so a field the page
// can't draw (say, a setting name without a dot) shows up here, not as a blank window.
// What the main process answers; jsdom has no IntersectionObserver.
Object.assign(window.filemarkDesktop, {
  commandHelp: vi.fn(async () => allCommands.map(commandData)),
  dataFolder: vi.fn(async () => "/data"),
});
globalThis.IntersectionObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): [] {
    return [];
  }
} as unknown as typeof IntersectionObserver;

it("draws the whole Help page with every feature", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(createElement(HelpPage)));
  const text = host.textContent ?? "";
  const missing = FEATURES.filter((f) => !text.includes(f.title)).map((f) => f.id);
  expect(missing).toEqual([]);
  await act(async () => root.unmount());
});

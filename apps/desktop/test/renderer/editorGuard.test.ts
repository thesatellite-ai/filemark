import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { arm, SETTLE_MS, takeFrozen } from "@/app/renderGuard";
import { HostEditorPane } from "@/app/shell/HostEditorPane";
import { createHost } from "../../src/renderer/src/host";

// A file shown in the editor at the start had loaded: after a crash it must
// open again, not be skipped as one that froze the window. Only the Viewer
// used to settle the guard, so every file shown as text was skipped.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shelf = new Map<string, unknown>();
Object.assign(window.filemarkDesktop, {
  storageGet: vi.fn(async (_scope: string, key: string) => shelf.get(key) ?? null),
  storageSet: vi.fn(async (_scope: string, key: string, value: unknown) => void shelf.set(key, value)),
  storageDelete: vi.fn(async (_scope: string, key: string) => void shelf.delete(key)),
});
const host = createHost("0.0.0", true);
setHost({ ...host, editor: { ...host.editor!, Editor: () => createElement("p", null, "The text") } });

afterEach(() => vi.useRealTimers());

it("a file shown in the editor counts as loaded once drawn", async () => {
  vi.useFakeTimers();
  await arm("f1:Notes.md", "Notes.md");
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  await act(async () => root.render(createElement(HostEditorPane, { fileId: "f1:Notes.md", side: "left", active: true })));
  expect(box.textContent).toBe("The text");
  await act(async () => void vi.advanceTimersByTime(SETTLE_MS));
  vi.useRealTimers();
  expect(await takeFrozen("f1:Notes.md")).toBeNull();
  await act(async () => root.unmount());
});

it("a file that never got drawn is still reported", async () => {
  await arm("f1:Big.md", "Big.md");
  expect((await takeFrozen("f1:Big.md"))?.name).toBe("Big.md");
});

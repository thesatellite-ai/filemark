import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { StorageAdapter } from "@filemark/core";
import { TaskCheckbox } from "../../../../packages/mdx-viewer/src/TaskCheckbox";

// A task ticked on disk stayed unticked in the open page: the box kept the
// state it was first drawn with. The reader's own ticks are kept by Filemark.

const FILE = { id: "docs/plan.md", name: "plan.md", path: "docs/plan.md" } as never;

let host: HTMLElement;
let root: Root;
let kept: Record<string, unknown>;
const storage: StorageAdapter = {
  get: async <T,>(key: string) => (kept[key] as T) ?? null,
  set: async (key, value) => void (kept[key] = structuredClone(value)),
  delete: async (key) => void delete kept[key],
};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  kept = {};
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

/** One task line as the page draws it: the box inside its list item. */
async function draw(checked: boolean, line = 5): Promise<HTMLInputElement> {
  await act(async () => {
    root.render(createElement("li", { "data-fv-task-line": line }, createElement(TaskCheckbox, { file: FILE, storage, checked, readOnly: true })));
  });
  // The kept ticks are read after the first draw.
  await act(async () => {});
  return host.querySelector("input")!;
}

/** Lets the kept ticks be written: they go out together, a moment later. */
const written = () => act(async () => void (await new Promise((done) => setTimeout(done, 10))));

it("a task ticked or unticked in the file shows so in the open page", async () => {
  expect((await draw(false)).checked).toBe(false);
  expect((await draw(true)).checked).toBe(true);
  expect((await draw(false)).checked).toBe(false);
});

it("the reader's tick stays when the file changes elsewhere, and goes once the file ticks the task too", async () => {
  const box = await draw(false);
  await act(async () => box.click());
  await written();
  expect(box.checked).toBe(true);
  expect(kept["fv:task:v2:docs/plan.md"]).toEqual({ L5: true });
  // Drawn again for a change on another line: the tick is still there.
  expect((await draw(false)).checked).toBe(true);
  // The file ticks it too: the same, and the tick is no longer needed.
  expect((await draw(true)).checked).toBe(true);
  await written();
  expect(kept["fv:task:v2:docs/plan.md"]).toEqual({});
  // So the file's next change of this task shows.
  expect((await draw(false)).checked).toBe(false);
});

it("a tick kept from before is shown over the file, and unticking it leaves no mark", async () => {
  kept["fv:task:v2:docs/plan.md"] = { L5: true };
  const box = await draw(false);
  expect(box.checked).toBe(true);
  await act(async () => box.click());
  await written();
  expect(box.checked).toBe(false);
  expect(kept["fv:task:v2:docs/plan.md"]).toEqual({});
});

it("a program ticking many tasks at once neither brings back a mark nor loses a tick made then", async () => {
  // Storage that answers late, in a different order each time.
  let n = 0;
  let reads = 0;
  let writes = 0;
  const later = <T,>(value: () => T): Promise<T> => new Promise((done) => setTimeout(() => done(value()), (n++ * 7) % 5));
  const slow: StorageAdapter = {
    get: <T,>(key: string) => (reads++, later(() => structuredClone(kept[key]) as T)),
    set: (key, value) => (writes++, later(() => void (kept[key] = structuredClone(value)))),
    delete: (key) => later(() => void delete kept[key]),
  };
  const marks: Record<string, boolean> = {};
  for (let i = 1; i <= 50; i++) marks[`L${i}`] = true;
  kept["fv:task:v2:docs/plan.md"] = marks;
  const list = (ticked: boolean) =>
    createElement(
      "ul",
      null,
      ...Array.from({ length: 51 }, (_, i) =>
        createElement("li", { key: i, "data-fv-task-line": i + 1 }, createElement(TaskCheckbox, { file: FILE, storage: slow, checked: i < 50 && ticked, readOnly: true })),
      ),
    );
  const wait = () => act(async () => void (await new Promise((done) => setTimeout(done, 60))));
  await act(async () => root.render(list(false)));
  await wait();
  reads = 0;
  writes = 0;
  // A program ticks the 50 tasks in the file: the reader's marks now match it.
  await act(async () => root.render(list(true)));
  // The reader ticks the last task while those are being dropped.
  await act(async () => host.querySelectorAll("input")[50]!.click());
  await wait();
  expect(kept["fv:task:v2:docs/plan.md"]).toEqual({ L51: true });
  // The boxes share one read; each write (gathered, at most a few) reads the
  // stored ticks fresh first.
  expect(writes).toBeLessThanOrEqual(3);
  expect(reads).toBe(writes);
});

import { act, createElement, type FunctionComponent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { Viewer } from "@/app/shell/Viewer";
import { useLibrary } from "@/app/store";
import { createHost } from "../../src/renderer/src/host";

// The page showed another file's text under a new tab for as long as the new
// file was read and drawn: seconds for a long one.

vi.mock("@/app/registry", async (real) => ({
  ...(await real<typeof import("@/app/registry")>()),
  getRenderer: () => ({ content }: { content: string }) => createElement("article", null, content.slice(0, 40)),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
setHost({ ...createHost("0.0.0", true), assets: undefined, EmptyView: () => createElement("p", null, "Welcome") });

const SIZES = { small: 1_000, long: 120_000, big: 600_000 };
type Size = keyof typeof SIZES;
let files = 0;
/** A file nobody opened before. */
function add(size: Size): { id: string; text: string } {
  const id = `f${++files}`;
  const text = `The ${size} text of ${id}. `.padEnd(SIZES[size], "x");
  const file = { id, name: `${id}.md`, ext: "md", path: `${id}.md`, sourceUrl: `file:///${id}.md` };
  useLibrary.setState((s) => ({ files: { ...s.files, [id]: file } }) as never);
  disk.set(file.sourceUrl, text);
  return { id, text };
}
const disk = new Map<string, string>();
/** Lets the disk answer. */
let answer: () => void;

let box: HTMLElement;
let root: Root;
const show = (id: string | null) => act(async () => root.render(createElement(Viewer as FunctionComponent<{ fileId: string | null }>, { fileId: id })));
const read = () => act(async () => {
  answer();
  await new Promise((done) => setTimeout(done, 150));
});
const sign = () => box.querySelector("[data-fv-opening] [role=status]")?.textContent;

beforeEach(async () => {
  let gate!: Promise<void>;
  const close = () => void (gate = new Promise((open) => (answer = () => (open(), close()))));
  close();
  vi.stubGlobal("fetch", async (url: string) => {
    await gate;
    const text = disk.get(url);
    if (text === undefined) throw new Error("gone");
    return { ok: true, text: async () => text };
  });
  useLibrary.setState({ files: {}, skippedFile: null, activeFileId: null } as never);
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(async () => {
  await act(async () => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
});

describe("a switch never shows the text of the file before", () => {
  const sizes = Object.keys(SIZES) as Size[];
  for (const from of sizes)
    for (const to of sizes)
      it(`${from} to ${to}, and back`, async () => {
        const [a, b] = [add(from), add(to)];
        await show(a.id);
        await read();
        expect(box.textContent).toContain(`text of ${a.id}.`);

        await show(b.id);
        expect(box.textContent).not.toContain(`text of ${a.id}.`);
        expect(sign()).toBe(`Opening ${b.id}.md…`);
        await read();
        expect(box.textContent).toContain(`text of ${b.id}.`);
        expect(sign()).toBeUndefined();

        await show(a.id);
        expect(box.textContent).not.toContain(`text of ${b.id}.`);
        // A short file seen before is there at once; a long one is read first.
        if (from === "small") expect(box.textContent).toContain(`text of ${a.id}.`);
        else expect(sign()).toBe(`Opening ${a.id}.md…`);
        await read();
        expect(box.textContent).toContain(`text of ${a.id}.`);
      });
});

it("a short file that comes back at once is read again", async () => {
  const [a, b] = [add("small"), add("small")];
  await show(a.id);
  await read();
  await show(b.id);
  await read();
  disk.set(`file:///${a.id}.md`, "Changed since");
  await show(a.id);
  await read();
  expect(box.textContent).toBe("Changed since");
});

it("a long text waits until the sign is painted", async () => {
  const b = add("long");
  await show(b.id);
  let paint!: FrameRequestCallback;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => ((paint = f), 1));
  await act(async () => {
    answer();
    await new Promise((done) => setTimeout(done, 20));
  });
  expect(sign()).toBe(`Opening ${b.id}.md…`);
  await act(async () => {
    paint(0);
    await new Promise((done) => setTimeout(done, 20));
  });
  expect(box.textContent).toContain(`text of ${b.id}.`);
});

it("a page in the background, which paints nothing, opens it too", async () => {
  const b = add("long");
  vi.stubGlobal("requestAnimationFrame", () => 1);
  await show(b.id);
  await read();
  expect(box.textContent).toContain(`text of ${b.id}.`);
});

it("an error of the file before is not shown under the next one", async () => {
  const [a, b] = [add("small"), add("small")];
  disk.delete(`file:///${a.id}.md`);
  await show(a.id);
  await read();
  expect(box.textContent).toContain("Folder access");
  await show(b.id);
  expect(box.textContent).toBe(`Opening ${b.id}.md…`);
});

it("a file not opened again says why, and opens from there", async () => {
  const a = add("small");
  const setActive = vi.fn(async () => undefined);
  useLibrary.setState({ skippedFile: { id: a.id, name: `${a.id}.md` }, setActive } as never);
  await show(null);
  expect(box.textContent).toContain(`${a.id}.md is not open`);
  expect(box.textContent).not.toContain("Welcome");
  await act(async () => box.querySelector("button")!.click());
  expect(setActive).toHaveBeenCalledWith(a.id);
  expect(useLibrary.getState().skippedFile).toBeNull();
  expect(box.textContent).toContain("Welcome");
});

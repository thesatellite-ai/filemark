// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sessionHandles } from "../sessionHandles";
import { useLibrary, type LibraryFile, type LibraryFolder } from "../store";
import { SearchPalette } from "./SearchPalette";

const FILES = { "garden.md": "Tomatoes need sun.", "shed.md": "The xylophone hides here." };

let root: Root;
/** Lets the pending file reads finish. */
let finishReading: () => void;

const file = (name: string): LibraryFile => ({ id: name, name, ext: "md", path: name, folderId: "f", size: 1, lastOpenedAt: 0 });

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Things the list calls that jsdom doesn't have.
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Element.prototype.scrollIntoView = () => {};

  const disk = new Promise<void>((done) => (finishReading = done));
  const handles = Object.entries(FILES).map(([name, text]) => {
    const handle: Pick<FileSystemFileHandle, "getFile"> = {
      getFile: async () => {
        await disk;
        const read: Pick<File, "text" | "size"> = { size: text.length, text: async () => text };
        return read as File;
      },
    };
    return [name, handle as FileSystemFileHandle] as const;
  });
  sessionHandles.register("f", {} as FileSystemDirectoryHandle, new Map(handles));
  const folder: LibraryFolder = { id: "f", name: "field-notes", addedAt: 0, handleId: "" };
  useLibrary.setState({ folders: { f: folder }, files: Object.fromEntries(Object.keys(FILES).map((n) => [n, file(n)])) });

  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(SearchPalette, { open: true, onOpenChange: () => {} })));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function type(text: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  await act(async () => {
    // React ignores a plain `input.value = …`; it listens to the native setter.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const hits = () => [...document.querySelectorAll("[cmdk-item]")].map((el) => el.querySelector(".font-medium")?.textContent);

it("a word typed before the files are read is found once they are", async () => {
  await type("xylophone");
  expect(hits()).toEqual([]);
  expect(document.body.textContent).toContain("Reading files…");
  await act(async () => finishReading());
  await vi.waitFor(() => act(async () => expect(hits()).toEqual(["shed.md"])));
  expect(document.body.textContent).not.toContain("Reading files…");
});

it("says so when nothing matches", async () => {
  await act(async () => finishReading());
  await type("zeppelin");
  await vi.waitFor(() => act(async () => expect(document.body.textContent).toContain("No matches")));
});

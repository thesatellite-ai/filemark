import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFSAAssetResolver } from "./fsaAssets";

type Tree = { [name: string]: Tree | string };

/** A folder handle over plain objects, as strict about names as the real one. */
function dir(tree: Tree): FileSystemDirectoryHandle {
  const get = (name: string): Tree | string => {
    if (!name || name === "." || name === ".." || /[/\\]/.test(name)) throw new TypeError("Name is not allowed.");
    if (!(name in tree)) throw new DOMException("not found", "NotFoundError");
    return tree[name]!;
  };
  return {
    getDirectoryHandle: async (name: string) => dir(get(name) as Tree),
    getFileHandle: async (name: string) => ({ getFile: async () => get(name) }),
  } as unknown as FileSystemDirectoryHandle;
}

const tree: Tree = {
  docs: { "my map.png": "space", "é 図.png": "letters", "50% off.png": "percent", "a%20b.png": "literal", "what?.png": "question", "plain.png": "plain" },
  "shared pics": { "x#1.png": "hash" },
};
const resolve = (rel: string) => createFSAAssetResolver(dir(tree), "docs/PLAN.md").resolve(rel);

beforeEach(() => void vi.spyOn(URL, "createObjectURL").mockImplementation((file) => `blob:${String(file)}`));
afterEach(() => void vi.restoreAllMocks());

describe("pictures of a document in an opened folder", () => {
  it.each([
    ["plain.png", "plain"],
    ["./my%20map.png", "space"],
    ["my map.png", "space"],
    ["%C3%A9%20%E5%9B%B3.png", "letters"],
    ["50%25%20off.png", "percent"],
    ["50% off.png", "percent"],
    ["a%20b.png", "literal"],
    ["what%3F.png", "question"],
    ["what?.png", "question"],
    ["plain.png?v=2", "plain"],
    ["../shared%20pics/x%231.png", "hash"],
  ])("%s", async (rel, file) => expect(await resolve(rel)).toBe(`blob:${file}`));

  it("does not let an encoded slash or dots leave the folder", async () => {
    expect(await resolve("..%2Fshared%20pics%2Fx%231.png")).toBeNull();
    expect(await resolve("%2E%2E/shared%20pics/x%231.png")).toBeNull();
  });

  it("says nothing is there for a missing one", async () => expect(await resolve("no%20such.png")).toBeNull());
});

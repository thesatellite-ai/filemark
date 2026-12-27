import { describe, expect, it } from "vitest";
import { pairDropped } from "./droppedFiles";

const file = (name: string) => new File(["x"], name);
const handle = (name: string, kind = "file") => ({ name, kind }) as unknown as FileSystemHandle;

describe("pairDropped", () => {
  it("keeps every file of the drop, in order", () => {
    const out = pairDropped([file("one.md"), file("two.md")], [handle("one.md"), handle("two.md")], []);
    expect(out.map((d) => [d.file.name, d.handle?.name])).toEqual([["one.md", "one.md"], ["two.md", "two.md"]]);
  });

  it("gives two files of the same name their own handle and address", () => {
    const a = handle("README.md");
    const b = handle("README.md");
    const out = pairDropped([file("README.md"), file("README.md")], [a, b], ["file:///a/README.md", "file:///b/README.md"]);
    expect(out[0]!.handle).toBe(a);
    expect(out[1]!.handle).toBe(b);
    expect(out.map((d) => d.sourceUrl)).toEqual(["file:///a/README.md", "file:///b/README.md"]);
  });

  it("pairs by name when folders are listed only among the handles", () => {
    const b = handle("two words.md");
    const out = pairDropped([file("two words.md")], [handle("notes", "directory"), b], ["file:///n/notes/", "file:///n/two%20words.md"]);
    expect(out[0]!.handle).toBe(b);
    expect(out[0]!.sourceUrl).toBe("file:///n/two%20words.md");
  });

  it("works with no handles and no addresses", () => {
    expect(pairDropped([file("one.md")], [null], [])[0]).toMatchObject({ handle: null, sourceUrl: undefined });
  });

  it("never treats a folder as a file's handle", () => {
    expect(pairDropped([file("notes.md")], [handle("notes.md", "directory")], [])[0]!.handle).toBeNull();
  });
});

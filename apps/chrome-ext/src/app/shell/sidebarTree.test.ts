import { describe, expect, it } from "vitest";
import { FolderTree, visibleLines, type TreeFile } from "./sidebarTree";

const file = (path: string): TreeFile => ({ id: `f:${path}`, path });
const lines = (tree: FolderTree, collapsed: Record<string, boolean> = {}) =>
  visibleLines("f", tree.root, collapsed).map((l) => `${"  ".repeat(l.depth)}${l.name}`);

describe("sidebar tree", () => {
  const paths = ["b.md", "A.md", "a.md", "docs/10.md", "docs/2.md", "docs/sub/x.md", "Notes/z.md", "c.md"];

  it("sorts folders first, without regard to capitals, numbers by value", () => {
    const tree = new FolderTree(true);
    tree.update(paths.map(file));
    expect(lines(tree)).toEqual(["docs", "  sub", "    x.md", "  2.md", "  10.md", "Notes", "  z.md", "a.md", "A.md", "b.md", "c.md"]);
    expect(lines(tree, { docs: true })).toEqual(["docs", "Notes", "  z.md", "a.md", "A.md", "b.md", "c.md"]);
  });

  it("a file that comes or goes changes only its place, the same as building again", () => {
    const tree = new FolderTree(false);
    tree.update(paths.map(file));
    const v = tree.version;
    const next = [...paths.filter((p) => p !== "docs/sub/x.md" && p !== "b.md"), "docs/3.md", "B2.md", "new/deep/one.md"];
    tree.update(next.map(file));
    expect(tree.version).toBe(v + 1);
    const fresh = new FolderTree(false);
    fresh.update(next.map(file));
    expect(lines(tree)).toEqual(lines(fresh));
    expect(lines(tree)).not.toContain("  sub"); // left empty, so gone
  });

  it("keeps empty folders the host names, also when their last file goes", () => {
    const tree = new FolderTree(true);
    tree.update(["docs/a.md", "b.md"].map(file), ["empty", "docs/new/deeper"]);
    expect(lines(tree)).toEqual(["docs", "  new", "    deeper", "  a.md", "empty", "b.md"]);
    tree.update(["b.md"].map(file), ["empty", "docs/new/deeper"]);
    expect(lines(tree)).toEqual(["docs", "  new", "    deeper", "empty", "b.md"]);
    tree.update(["b.md"].map(file), []);
    expect(lines(tree)).toEqual(["b.md"]);
  });

  it("the same files leave the tree as it is", () => {
    const tree = new FolderTree(true);
    tree.update(paths.map(file));
    const { root, version } = tree;
    tree.update([...paths].reverse().map(file));
    expect(tree.root).toBe(root);
    expect(tree.version).toBe(version);
  });

  it("one change in 5,000 files is quick", () => {
    const many = Array.from({ length: 5000 }, (_, i) => file(`d${i % 50}/doc-${i}.md`));
    const tree = new FolderTree(true);
    tree.update(many);
    const start = performance.now();
    tree.update([...many.slice(1), file("d7/added.md")]);
    expect(performance.now() - start).toBeLessThan(50); // a full sort took about 50 ms in the app
    expect(visibleLines("f", tree.root, {}).length).toBe(5000 + 50);
  });
});

import { afterEach, describe, it, expect, vi } from "vitest";
import { drawForTest as draw } from "../drawForTest";
import { loadText } from "../DataBlock";

// Data written inside <Heatmap> / <Treemap>. A blank line ends the HTML
// block, so the rows after it reach the component as markdown paragraphs.
describe("data written inside a tag", () => {
  it("Heatmap reads rows, also after a blank line", () => {
    const html = draw(
      ['<Heatmap year="2026">', "day,commits", "2026-01-05,3", "", "2026-01-06,7", "2026-01-07,2", "</Heatmap>"].join("\n")
    );
    expect(html).not.toContain("no data");
    // Each day cell is titled "<date> — <value>".
    expect(html).toContain(" — 3</title>");
    expect(html).toContain(" — 7</title>");
    expect(html).toContain(" — 2</title>");
  });

  it("a closing tag right after a row still ends the tag", () => {
    const html = draw(
      ['<Heatmap year="2026">', "day,commits", "2026-01-05,3", "", "2026-01-06,7", "</Heatmap>", "", "after text"].join("\n")
    );
    expect(html).toContain(" — 7</title>");
    expect(html).toContain("after text");
  });

  it("rows run together on one line: the box says one row per line", () => {
    const heat = draw(["<Heatmap>", "day,commits 2026-01-05,3 2026-01-06,7", "</Heatmap>"].join("\n"));
    expect(heat).toContain("one row per line");
    const tree = draw(["<Treemap>", "name,value Alpha,40 Beta,30", "</Treemap>"].join("\n"));
    expect(tree).toContain("one row per line");
  });

  it("Treemap reads rows, also after a blank line", () => {
    const html = draw(
      ["<Treemap>", "name,value,group", "Alpha,40,one", "", "Beta,30,two", "Gamma two,20,two", "</Treemap>"].join("\n")
    );
    expect(html).not.toContain("no rows");
    expect(html).toContain("Alpha");
    expect(html).toContain("Beta");
    expect(html).toContain("Gamma two");
  });
});

describe("loadText (src= of data tags)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads a relative path through the host's file resolver", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return new Response("day,commits\n2026-01-05,3");
    });
    const assets = { resolve: async (p: string) => `blob:folder/${p.replace("./", "")}` };
    expect(await loadText("./activity.csv", assets as never)).toContain("2026-01-05,3");
    expect(fetched).toEqual(["blob:folder/activity.csv"]);
  });

  it("says why when there is no folder to read from", async () => {
    await expect(loadText("./activity.csv", undefined)).rejects.toThrow(/relative paths/);
  });
});

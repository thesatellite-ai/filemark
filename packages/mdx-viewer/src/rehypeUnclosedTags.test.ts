import { describe, it, expect } from "vitest";
import { drawForTest as draw } from "./drawForTest";

const NOTE = "has no closing tag";

describe("components that draw no children", () => {
  it("an unclosed <Chart> keeps the text after it and names the tag and line", () => {
    const html = draw(["---", "title: T", "---", "# Doc", "", '<Chart type="bar">', "", "after text", "", "## Next"].join("\n"));
    expect(html).toContain("after text");
    expect(html).toContain("Next");
    expect(html).toContain("&lt;Chart&gt; on line 6 has no closing tag");
  });

  it("an unclosed <TaskList> keeps the text after it", () => {
    const html = draw(["# Doc", "", "<TaskList>", "", "after text"].join("\n"));
    expect(html).toContain("after text");
    expect(html).toContain("&lt;TaskList&gt; on line 3");
  });

  it("a self-closed <TaskStats md/> keeps the text after it, with no note", () => {
    const html = draw(["# Doc", "", "<TaskStats md/>", "", "after text"].join("\n"));
    expect(html).toContain("after text");
    expect(html).not.toContain(NOTE);
  });

  it("a self-closed tag inside a line or a heading keeps the rest", () => {
    const html = draw(['text <Sparkline data="1,2,3"/> more words', "", "## Head <TaskStats md/> tail"].join("\n"));
    expect(html).toContain("more words");
    expect(html).toContain("tail");
    expect(html).not.toContain(NOTE);
  });

  it("leaves a closed tag and the text after it as they were", () => {
    const html = draw(["# Doc", "", '<Chart src="./a.csv"></Chart>', "", "after text"].join("\n"));
    expect(html).toContain("after text");
    expect(html).not.toContain(NOTE);
  });

  it("a self-closed data component (<Heatmap src=… />) keeps the text after it", () => {
    const html = draw(['<Heatmap src="./a.csv" />', "", "after text", "", '<Treemap src="./b.csv"/>', "", "more text"].join("\n"));
    expect(html).toContain("after text");
    expect(html).toContain("more text");
    expect(html).not.toContain(NOTE);
  });

  it("leaves components that read their children as data alone", () => {
    const html = draw(["<Treemap>", "name,value", "Alpha,40", "Beta,30", "</Treemap>", "", "after text"].join("\n"));
    expect(html).toContain("Alpha");
    expect(html).toContain("after text");
    expect(html).not.toContain(NOTE);
  });
});

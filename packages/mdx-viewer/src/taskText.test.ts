import { describe, it, expect } from "vitest";
import { drawForTest as draw } from "./drawForTest";

// The page shows the words of a task line that are no labels, as the task
// panel and `filemark tasks` do, and a ⚠ only for a label written wrong.

const textOf = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");

describe("task lines in the page", () => {
  it("keeps the words the parser leaves in the text", () => {
    const html = draw("- [ ] Write the spec @alice due:2026-12-20 ~3h !high #spec\n");
    expect(textOf(html)).toContain("Write the spec @alice due:2026-12-20 ~3h");
    expect(html).toContain("P0");
    expect(textOf(html)).toContain("# spec");
  });

  it("explains its ⚠ in words", () => {
    const html = draw("- [ ] Write the spec due:2026-12-20 ~3h #spec\n");
    expect(html).toContain("due:2026-12-20 is not read as a due date. Write it as ~2026-12-20");
    expect(html).toContain("An estimate is written &amp;3h");
  });

  it("keeps a word it does not know", () => {
    const html = draw("- [ ] Plan the trip est:3h @bob\n");
    expect(textOf(html)).toContain("Plan the trip est:3h");
    expect(textOf(html)).toContain("@ bob");
  });

  it("shows no ⚠ for a clean line", () => {
    const html = draw("- [ ] Order the seeds @sam !high ~2026-12-20 #shop\n- [ ] Fix it !important\n");
    expect(textOf(html)).not.toContain("Order the seeds @sam");
    expect(textOf(html)).toContain("Fix it !important");
    expect(html).not.toContain("⚠");
  });

  it("keeps a written field whole", () => {
    expect(textOf(draw("- [ ] U10 est e @bob [estimate:: 3h]\n"))).toContain("U10 est e @bob [estimate:: 3h]");
  });
});

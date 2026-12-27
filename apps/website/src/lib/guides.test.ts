import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GUIDES, rewriteGuideLinks } from "./guides";

const guidesDir = new URL("../../../../docs/guides/", import.meta.url);
const files = readdirSync(guidesDir)
  .filter((f) => f.endsWith(".md") && f !== "README.md")
  .map((f) => f.replace(/\.md$/, ""));

describe("desktop guides", () => {
  it("has one page for every file in docs/guides", () => {
    expect(GUIDES.map((g) => g.slug).sort()).toEqual([...files].sort());
    for (const g of GUIDES) {
      expect(g.title.length).toBeGreaterThan(0);
      expect(g.body.startsWith("# ")).toBe(false);
    }
  });

  it("lists every guide in the sitemap", () => {
    const sitemap = readFileSync(new URL("../../public/sitemap.xml", import.meta.url), "utf8");
    expect(sitemap).toContain("/apps/filemark/docs/guides</loc>");
    for (const slug of files) expect(sitemap).toContain(`/apps/filemark/docs/guides/${slug}</loc>`);
  });

  it("turns guide links into site links and other files into GitHub links", () => {
    const md = "[a](./links.md) [b](./work-with-agents.md#needs-you) [c](../../README.md) [d](https://x.test/a.md) [e](#top) [f](./README.md)";
    expect(rewriteGuideLinks(md, "/apps/filemark/")).toBe(
      "[a](/apps/filemark/docs/guides/links) [b](/apps/filemark/docs/guides/work-with-agents#needs-you) " +
        "[c](https://github.com/thesatellite-ai/filemark/blob/main/README.md) [d](https://x.test/a.md) [e](#top) [f](/apps/filemark/docs/guides)",
    );
  });

  it("leaves no link to a .md file of the guides folder in any page", () => {
    for (const g of GUIDES) {
      expect(rewriteGuideLinks(g.body, "/apps/filemark/")).not.toMatch(/\]\((?:\.\/)?[\w-]+\.md/);
    }
  });
});

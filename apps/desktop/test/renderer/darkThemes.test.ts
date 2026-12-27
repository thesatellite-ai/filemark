import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DARK_THEMES, isDarkTheme } from "@filemark/core";
import { THEMES } from "@/app/themeOptions";

const ROOT = join(__dirname, "../../../..");
const read = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const SHEETS = ["packages/mdx-viewer/src/styles.css", "packages/mdx-viewer/src/github.css", "apps/chrome-ext/src/styles/index.css", "apps/desktop/src/renderer/src/styles.css"];

/** How light the page of a theme is, 0 to 1, from its own stylesheet. */
function pageLightness(id: string): number {
  const own = `examples/themes/${id}.css`;
  const css = read(existsSync(join(ROOT, own)) ? own : "apps/chrome-ext/src/styles/index.css");
  const block = id === "light" ? css.slice(css.indexOf(":root {")) : css.slice(css.indexOf(`html[data-theme="${id}"] {`));
  return Number(/--background:\s*oklch\(([\d.]+)/.exec(block)![1]);
}

describe("themes with a dark page", () => {
  it.each(THEMES.map((t) => t.id))("%s counts as dark exactly when its page is dark", (id) => {
    expect(isDarkTheme(id)).toBe(pageLightness(id) < 0.5);
  });

  it("every stylesheet rule for dark themes names them all", () => {
    for (const sheet of SHEETS) {
      // The palette of the dark theme itself, and GitHub's own rule for the Mac's setting, are for one theme.
      const rules = read(sheet).split("\n").filter((l) => l.includes('[data-theme="dark"]') && !/^html\[data-theme="dark"\] \{|^ {2}\.markdown-body, /.test(l));
      expect(rules.length, sheet).toBeGreaterThan(0);
      for (const rule of rules) for (const id of DARK_THEMES) expect(rule, sheet).toContain(`[data-theme="${id}"]`);
    }
  });

  it("no code asks for the dark theme by name", () => {
    const code = (dir: string): string[] => readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test.")).map((f) => `${dir}/${f}`);
    const files = [...readdirSync(join(ROOT, "packages")).filter((p) => existsSync(join(ROOT, "packages", p, "src"))).map((p) => `packages/${p}/src`), "apps/chrome-ext/src", "apps/desktop/src"].flatMap(code);
    expect(files.filter((f) => /mode\s*[=!]==\s*"dark"/.test(read(f)))).toEqual([]);
  });
});

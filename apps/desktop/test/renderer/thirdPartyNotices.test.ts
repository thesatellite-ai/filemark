import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(resolve(process.cwd(), "../..", path), "utf8");

describe("third-party notices", () => {
  it.each([
    "apps/chrome-ext/vite.config.ts",
    "apps/desktop/vite.renderer.config.ts",
    "apps/vscode/vite.webview.config.ts",
    "apps/website/vite.config.ts",
  ])("%s puts them in the build", (config) => {
    expect(read(config)).toContain("thirdPartyNotices()");
  });

  it("names the elkjs that is installed, its licence and its source", () => {
    const version = /^ {2}elkjs@([\d.]+):/m.exec(read("pnpm-lock.yaml"))?.[1];
    const notices = read("THIRD_PARTY_NOTICES.md");
    expect(version).toBeTruthy();
    expect(notices).toContain(`Version ${version}, unchanged.`);
    expect(notices).toContain("https://github.com/kieler/elkjs");
    expect(notices).toContain("Eclipse Public License - v 2.0");
  });
});

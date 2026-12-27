import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (path: string): string => readFileSync(join(import.meta.dirname, "../../../chrome-ext/src", path), "utf8");

/** The scrollbar lies over the list, so the list keeps the bar's width free on its right. */
it("the sidebar list leaves the scrollbar's own width free", () => {
  const bar = /"h-full w-([\d.]+) /.exec(read("components/ui/scroll-area.tsx"))?.[1];
  const list = /<ScrollArea[^>]*>\s*<div[\s\S]*?className="([^"]*)"/.exec(read("app/shell/Sidebar.tsx"))?.[1];
  expect(bar).toBeDefined();
  expect(list?.split(" ")).toContain(`pr-${bar}`);
});

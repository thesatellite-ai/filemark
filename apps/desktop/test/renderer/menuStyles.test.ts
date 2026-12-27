import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MENU_ROW } from "@/components/ui/menu-styles";

const roots = [join(__dirname, "../../src/renderer/src"), join(__dirname, "../../../chrome-ext/src/app")];
const files = roots.flatMap((root) => readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => join(root, f)));

// Each menu had its own row height, so some were nearly twice as tall as
// others. Rows, popups and separators all come from menu-styles.ts.
it("no menu sets its own row, popup or separator size", () => {
  expect(MENU_ROW).toContain("h-[22px]");
  const own = [/<Separator className="my-1"/, /<PopoverPrimitive\.Popup[^>]*className="/, /rounded-sm px-2[^"]*text-left/];
  const found = files.flatMap((f) => own.filter((shape) => shape.test(readFileSync(f, "utf8"))).map((shape) => `${f}: ${shape}`));
  expect(files.length).toBeGreaterThan(20);
  expect(found).toEqual([]);
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { MENU_ROW } from "@/components/ui/menu-styles";

it("the hand is on buttons, rows and tabs; menu rows and disabled ones keep the arrow", () => {
  const sheet = readFileSync(join(__dirname, "../../../chrome-ext/src/styles/index.css"), "utf8");
  const hand = /([^{}]*)\{\s*cursor: pointer;/.exec(sheet)?.[1] ?? "";
  for (const part of ["button", '[role="tab"]', '[role="treeitem"]']) expect(hand).toContain(part);
  expect(hand).not.toMatch(/option|menuitem/);
  expect(sheet).toMatch(/:disabled[^{}]*\{\s*cursor: default;/);
  expect(MENU_ROW.split(" ")).toContain("cursor-default");
});

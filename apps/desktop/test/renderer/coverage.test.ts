import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { allCommands as cliCommands } from "../../src/cli/commands";
import { everyAction, FILE_MENU, MAC_MENU, PALETTE, PARTS, type Covered } from "../../src/cli/coverage";
import { allCommands } from "../../src/renderer/src/commands";
import { MENU_COMMANDS, ROLE_MENU_ITEMS } from "../../src/shared/menuCommands";

/**
 * Everything the app can do can be done with a command, or src/cli/coverage.ts
 * says why not. A new palette entry, menu entry or button fails here until it
 * has its line there. Calls between the window and the app are checked by the
 * types of the tables themselves.
 */

const sorted = (names: Iterable<string>): string[] => [...new Set(names)].sort();

/** Where the app's own files and the shell shared with the extension are. */
const PLACES = { desktop: "src/renderer/src", app: "../chrome-ext/src/app", options: "../chrome-ext/src/options" };

/** What a person can do to a part: click, drop, right-click, send. */
const HANDLERS = /\bon(?:Click|DoubleClick|AuxClick|ContextMenu|Drop|Submit)=\{/g;

function handlersByFile(): Record<string, number> {
  const found: Record<string, number> = {};
  for (const [name, folder] of Object.entries(PLACES)) {
    const root = join(process.cwd(), folder);
    for (const file of readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx"))) {
      const count = (readFileSync(join(root, file), "utf8").match(HANDLERS) ?? []).length;
      if (count) found[`${name}/${relative(root, join(root, file))}`] = count;
    }
  }
  return found;
}

describe("the command line covers the app", () => {
  it("has a command or a reason for every palette entry", () => {
    expect(sorted(Object.keys(PALETTE)), "add the new entry to PALETTE in src/cli/coverage.ts").toEqual(sorted(allCommands().map((c) => c.id)));
  });

  it("has a command or a reason for every entry of the menu bar", () => {
    const ids = sorted(Object.values(MENU_COMMANDS).map((c) => c.id));
    expect(ids.filter((id) => !PALETTE[id])).toEqual([]);
    expect(sorted(Object.keys(MAC_MENU))).toEqual(sorted(ROLE_MENU_ITEMS.map((c) => c.id)));
  });

  it("has a command or a reason for every entry of a file's menu", () => {
    const source = readFileSync(join(process.cwd(), "src/renderer/src/tree/fileTree.ts"), "utf8");
    const ids = [...source.matchAll(/^\s+(?:\{ )?id: "([a-z-]+)",/gm)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(20);
    expect(sorted(Object.keys(FILE_MENU)), "add the new entry to FILE_MENU in src/cli/coverage.ts").toEqual(sorted(ids));
  });

  it("knows what every button, menu and drop place of the window does", () => {
    const listed = Object.fromEntries(Object.entries(PARTS).map(([file, part]) => [file, part.handlers]));
    expect(listed, "a part of the window got or lost a handler: say in PARTS (src/cli/coverage.ts) what it does and which command does the same, then correct the number").toEqual(handlersByFile());
  });

  it("names only commands that exist, and gives a reason where there is none", () => {
    const known = new Set([...cliCommands.map((c) => c.name), "help"]);
    const wrong = everyAction().flatMap(({ place, action, covered }) =>
      "none" in covered ? (covered.none.length > 20 ? [] : [`${place}: ${action}: no reason`]) : [...(covered.length ? [] : [`${place}: ${action}: nothing`]), ...covered.filter((c) => !known.has(c)).map((c) => `${place}: ${action}: no command ${c}`)],
    );
    expect(wrong).toEqual([]);
  });

  it("writes the table when asked", () => {
    const to = process.env.COVERAGE_TABLE;
    const cell = (covered: Covered): string => ("none" in covered ? `none: ${covered.none}` : covered.map((c) => `\`${c}\``).join(", "));
    const rows = everyAction();
    const table = ["| Where | Action | Command |", "|---|---|---|", ...rows.map((r) => `| ${r.place} | ${r.action} | ${cell(r.covered)} |`)].join("\n");
    if (to) writeFileSync(to, `${table}\n`);
    expect(table.split("\n")).toHaveLength(rows.length + 2);
  });
});

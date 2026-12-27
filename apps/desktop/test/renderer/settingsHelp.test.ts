import { describe, expect, it } from "vitest";
import { parse, type ParseError } from "jsonc-parser/lib/esm/main.js";
import { settingsSuggestions, type Schema, type SettingsSuggestion } from "../../src/renderer/src/settingsHelp";

const schema: Schema = {
  properties: {
    $schema: { type: "string" },
    "editor.word-wrap": { type: "boolean", default: true },
    "editor.minimap": { type: "boolean", default: false },
    "editor.auto-save": { type: "string", enum: ["off", "pause", "focus"], default: "off" },
    "editor.font-size": { type: "number", minimum: 8, maximum: 32, default: 14 },
  },
};

/** A settings file with `line` (holding `|` for the cursor) between two members. */
function file(line: string, { last = false } = {}): { text: string; offset: number } {
  const body = last
    ? `// Filemark settings.\n{\n  "$schema": "./settings.schema.json",\n  "editor.minimap": true\n${line}\n}\n`
    : `// Filemark settings.\n{\n  "$schema": "./settings.schema.json",\n${line}\n  "editor.minimap": true\n}\n`;
  return { text: body.replace("|", ""), offset: body.indexOf("|") };
}

/** What Monaco filters with: the text typed from the start of the range to the cursor. */
function shown(text: string, offset: number, s: SettingsSuggestion): boolean {
  const typed = text.slice(s.start, offset).trimStart().toLowerCase();
  return s.filterText.toLowerCase().startsWith(typed);
}

/** The file after accepting `label`, which must be shown for what was typed. */
function accept(line: string, label: string, opts?: { last?: boolean }): string {
  const { text, offset } = file(line, opts);
  const s = settingsSuggestions(text, offset, schema).find((x) => x.label === label);
  expect(s, `${label} offered at ${line}`).toBeDefined();
  if (!s) return text;
  expect(shown(text, offset, s), `${label} shown for ${line}`).toBe(true);
  let out = text.slice(0, s.start) + s.insertText + text.slice(s.end);
  if (s.commaAt !== undefined) out = `${out.slice(0, s.commaAt)},${out.slice(s.commaAt)}`;
  return out;
}

function valid(text: string): Record<string, unknown> {
  const errors: ParseError[] = [];
  const value = parse(text, errors, { allowTrailingComma: false, disallowComments: false });
  expect(errors, text).toEqual([]);
  return value;
}

describe("settings.jsonc completion", () => {
  it.each([
    ['  "editor.wo|', "typed, no closing quote"],
    ['  "editor.wo|"', "typed, closing quote added"],
    ["  editor.wo|", "typed with no quotes"],
    ['  "edi|"', "a few letters in quotes"],
    ["  edi|", "a few letters, no quotes"],
    ['  "|"', "empty quotes"],
    ["  |", "an empty line"],
  ])("a name at %j (%s) replaces what was typed and leaves valid JSONC, comma included", (line) => {
    const out = valid(accept(line, "editor.word-wrap"));
    expect(out["editor.word-wrap"]).toBe(true);
    expect(out["editor.minimap"]).toBe(true);
    expect(Object.keys(out)).toHaveLength(3);
  });

  it("a name after a member with no comma adds that comma", () => {
    const out = valid(accept('  "edi|', "editor.word-wrap", { last: true }));
    expect(out["editor.word-wrap"]).toBe(true);
  });

  it.each([
    ['  "editor.auto-save": pa|', '"pause"', "pause"],
    ['  "editor.auto-save": "|"', '"focus"', "focus"],
    ['  "editor.font-size": 3|', "32", 32],
  ])("a value of a member typed after one with no comma (%j) adds that comma", (line, label, value) => {
    const name = /"([^"]+)":/.exec(line)?.[1] ?? "";
    const out = valid(accept(line, label, { last: true }));
    expect(out[name]).toBe(value);
    expect(out["editor.minimap"]).toBe(true);
  });

  it("renaming a name that has a value keeps the value", () => {
    const out = valid(accept('  "editor.wo|": false,', "editor.word-wrap"));
    expect(out["editor.word-wrap"]).toBe(false);
  });

  it("names already in the file are not offered again", () => {
    const { text, offset } = file('  "|"');
    expect(settingsSuggestions(text, offset, schema).map((s) => s.label)).not.toContain("editor.minimap");
  });

  it.each([
    ['  "editor.auto-save": "|"', '"pause"', "pause"],
    ['  "editor.auto-save": "pa|"', '"pause"', "pause"],
    ['  "editor.auto-save": "pa|",', '"pause"', "pause"],
    ['  "editor.auto-save": pa|', '"pause"', "pause"],
    ['  "editor.auto-save": |', '"focus"', "focus"],
    ['  "editor.word-wrap": tr|', "true", true],
    ['  "editor.word-wrap": "|"', "false", false],
    ['  "editor.font-size": |', "32", 32],
    ['  "editor.font-size": 1|', "14", 14],
  ])("a value at %j accepts %s and leaves valid JSONC", (line, label, value) => {
    const name = /"([^"]+)":/.exec(line)?.[1] ?? "";
    const out = valid(accept(line, label));
    expect(out[name]).toBe(value);
  });

  it("a number offers its default and its range", () => {
    const { text, offset } = file('  "editor.font-size": |');
    const found = settingsSuggestions(text, offset, schema).map((s) => [s.label, s.detail]);
    expect(found).toEqual([
      ["14", "default"],
      ["8", "lowest"],
      ["32", "highest"],
    ]);
  });

  it("nothing is offered inside a comment", () => {
    const text = "// edi\n{\n}\n";
    expect(settingsSuggestions(text, 6, schema)).toEqual([]);
  });
});

import { existsSync } from "node:fs";
import { readSettingsFile, schemaPath, settingsPath, settingsSchema, SETTINGS_FILE } from "../../main/settingsFile";
import type { SettingsFileCheck, SettingsFileProblem } from "../../shared/contract";
import { CommandFailed } from "../args";
import { appFiles } from "../connection";
import { short } from "../render";
import type { CommandSpec } from "../spec";

const problemLine = (p: SettingsFileProblem): string => `  line ${p.line}, column ${p.column}: ${p.reason}`;

/** What is wrong in the file, as lines; empty when nothing is. */
/** What the app did to the file by itself at this start; not a problem. */
export const settingsNotesText = (check: SettingsFileCheck): string => (check.notes ?? []).map((n) => `Settings: ${n}`).join("\n");

export function settingsProblemText(check: SettingsFileCheck): string {
  if (check.ok && !check.warnings.length) return "";
  const head = check.ok
    ? `Settings: ${short(check.path)} has ${check.warnings.length === 1 ? "a value" : "values"} Filemark does not use:`
    : `Settings: ${short(check.path)} can't be read; the last good settings stay in use:`;
  return [head, ...check.errors.map(problemLine), ...check.warnings.map(problemLine)].join("\n");
}

export const settingsFileCommands: CommandSpec[] = [
  {
    name: "settings path",
    runs: "reads",
    summary: "Print where settings.jsonc is",
    details: [
      `Every setting is kept in one text file, ${SETTINGS_FILE}, in Filemark's data folder: JSON with // comments, as VS Code keeps its settings. It holds only the values that differ from the default, by the names of settings list.`,
      "Edit it in any editor, or in Filemark (command palette: Open settings file). A saved change applies at once in every window. Next to it, settings.schema.json describes every setting, so editors complete names and values.",
      "The app does not need to run.",
    ],
    output: "The full path. --json: {path, schema}; schema is the path of settings.schema.json.",
    examples: ["filemark settings path", "filemark settings path --json"],
    local: () => ({ path: settingsPath(appFiles.path), schema: schemaPath(appFiles.path) }),
    render: (r: { path: string }) => r.path,
  },
  {
    name: "settings check",
    runs: "reads",
    summary: "Check settings.jsonc: each mistake with its line and why",
    details: [
      "A file that is not valid JSON with comments is not used at all: the last good settings stay in use, and the app never writes over it until it is fixed.",
      "A wrong value (a misspelled choice, a number out of range) leaves out only that value. A name Filemark does not know stays in the file and is reported here.",
      "The app does not need to run.",
    ],
    output: "\"settings.jsonc is fine.\" --json: {path, ok: true, errors: [], warnings: [], missing}; missing is true while there is no file yet. The same problems as data: status --json, under settings.",
    errors: ["Anything to fix: the file can't be read, a value is left out, or a name is not known. Exit code 1; each problem, with its line, column and reason, is in the message."],
    examples: ["filemark settings check", "filemark settings check --json"],
    local: () => {
      const { check } = readSettingsFile(appFiles.path);
      const text = settingsProblemText(check);
      if (text) throw new CommandFailed("invalid", text);
      return { ...check, missing: !existsSync(check.path) };
    },
    render: (check: SettingsFileCheck & { missing: boolean }) =>
      check.missing ? `There is no ${short(check.path)} yet: every setting has its default. The app makes the file when it starts.` : [`${short(check.path)} is fine.`, settingsNotesText(check)].filter(Boolean).join("\n"),
  },
  {
    name: "settings schema",
    runs: "reads",
    summary: "Print the JSON schema of settings.jsonc: every setting, its values and its default",
    details: ["The same as settings.schema.json next to settings.jsonc. Agents can read it to know every name and what it allows.", "The app does not need to run."],
    output: "The JSON schema. --json: the same, as data.",
    examples: ["filemark settings schema", "filemark settings schema --json"],
    local: () => settingsSchema(),
    render: (schema: object) => JSON.stringify(schema, null, 2),
  },
];

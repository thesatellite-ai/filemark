import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unwatchFile, watch, watchFile, writeFileSync, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";
// The ES module build: the bundler can follow its imports, not those of the UMD one.
import { applyEdits, getNodeValue, modify, parseTree, printParseErrorCode, type FormattingOptions, type Node, type ParseError } from "jsonc-parser/lib/esm/main.js";
import { ACCOUNTS_SHAPE, defaults, HOSTS_SHAPE, KEY_NAMES, parseValue, readStored, SETTINGS, type SettingSpec, type SettingValue, type Stored } from "./settings";
import type { SettingsFileCheck, SettingsFileProblem } from "../shared/contract";
import { UserError } from "./errors";
import { readNames, readPairs } from "../shared/githubLink";

/*
 * Every setting in one text file, settings.jsonc, in the data folder: JSON
 * with comments, as VS Code keeps its settings. The file holds only the
 * values that differ from the default, by the names `filemark settings list`
 * shows. A file that can't be read keeps the last good values in use and is
 * never written over; one wrong value drops only that value.
 */

export const SETTINGS_FILE = "settings.jsonc";
export const SCHEMA_FILE = "settings.schema.json";
/** The 0.1.1 shelf the settings came from, kept as it was. */
export const OLD_SHELF_COPY = join("storage", "global.0.1.1.json");
/** The text of the file the last time it could be read: a file broken while the app was closed starts from it. */
const LAST_GOOD = join("storage", "settings.last-good.jsonc");
/** The name that points editors to the schema; not a setting. */
const SCHEMA_KEY = "$schema";

export const settingsPath = (home: string): string => join(home, SETTINGS_FILE);
export const schemaPath = (home: string): string => join(home, SCHEMA_FILE);

export type SettingsProblem = SettingsFileProblem;
export type SettingsCheck = SettingsFileCheck;

/** A value as the file holds it. */
type FileValue = string | number | boolean | string[] | Record<string, string>;

const MODIFIERS: Record<string, string> = { Mod: "Cmd", Alt: "Option", Shift: "Shift", Ctrl: "Ctrl" };
const KEY_SIGNS = Object.fromEntries(Object.entries(KEY_NAMES).map(([sign, code]) => [code, sign]));

/** "Mod+Shift+KeyF" as people write it: "Cmd+Shift+F". parseKey reads it back. */
export function readableKey(code: string): string {
  if (code === "off") return code;
  const parts = code.split("+");
  const key = parts.pop()!;
  const name = /^Key[A-Z]$/.test(key) ? key.slice(3) : /^Digit[0-9]$/.test(key) ? key.slice(5) : (KEY_SIGNS[key] ?? key);
  return [...parts.map((p) => MODIFIERS[p] ?? p), name].join("+");
}

/** A setting's value as the file writes it. */
export function fileValue(spec: SettingSpec, value: SettingValue): FileValue {
  switch (spec.kind.type) {
    case "key":
      return readableKey(String(value));
    case "accounts":
      return { ...readPairs(String(value)) };
    case "hosts":
      return readNames(String(value));
    default:
      return value;
  }
}

/** The value a setting has in the file, or the reason it can't be used. */
function valueFrom(spec: SettingSpec, raw: unknown): SettingValue {
  const { kind } = spec;
  const wrong = (allowed: string): never => {
    throw new Error(`${spec.name} can't be ${JSON.stringify(raw)}. Allowed: ${allowed}.`);
  };
  if (kind.type === "on-off") return typeof raw === "boolean" ? raw : wrong("true or false");
  if (kind.type === "number" && typeof raw !== "number") return wrong(`a number from ${kind.min} to ${kind.max}`);
  if (kind.type === "key" && typeof raw !== "string") return wrong('a key such as "Cmd+Shift+F", or "off"');
  if (kind.type === "accounts" || kind.type === "hosts") {
    const accounts = kind.type === "accounts";
    const text = accounts ? pairsText(raw) : listText(raw);
    if (text === null) return wrong(accounts ? 'owners and their accounts, as { "acme": "work" }' : 'a list of host names, as ["git.example.com"]');
    try {
      return text === "" ? "" : parseValue(spec, text);
    } catch {
      return wrong(accounts ? ACCOUNTS_SHAPE : HOSTS_SHAPE);
    }
  }
  if (typeof raw !== "string" && typeof raw !== "number") return wrong(kind.type === "choice" ? kind.choices.join(", ") : "a value");
  return parseValue(spec, String(raw));
}

/** As `filemark settings set` takes them; a person may write that text in the file too. */
function pairsText(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const pairs = Object.entries(raw);
  return pairs.every(([owner, account]) => typeof account === "string" && !/[,=]/.test(owner + account)) ? pairs.map((p) => p.join("=")).join(", ") : null;
}

function listText(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  return Array.isArray(raw) && raw.every((h) => typeof h === "string" && !h.includes(",")) ? raw.join(", ") : null;
}

/** Line and column (from 1) of an offset in the text. */
function placeOf(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, column: offset - before.lastIndexOf("\n") };
}

export interface ReadResult extends Omit<SettingsCheck, "path"> {
  /** The settings to use: the file's, filled up from `lastGood`. */
  stored: Stored;
}

/**
 * Reads the file's text. A file that is not one JSON object gives `lastGood`
 * back unchanged; a wrong value keeps that setting's value from `lastGood`.
 */
export function readSettingsText(text: string, lastGood: Stored): ReadResult {
  const parseErrors: ParseError[] = [];
  const root = parseTree(text, parseErrors, { allowTrailingComma: true, disallowComments: false });
  const errors: SettingsProblem[] = parseErrors.map((e) => ({ ...placeOf(text, e.offset), reason: readableParseError(e) }));
  if (!errors.length && root?.type !== "object") {
    errors.push({ ...placeOf(text, root?.offset ?? 0), reason: "The file must be one object in braces: { \"theme.mode\": \"dark\" }." });
  }
  if (errors.length || !root) return { ok: false, errors, warnings: [], stored: lastGood };

  const warnings: SettingsProblem[] = [];
  const stored = structuredClone(defaults());
  const seen = new Map<string, Node>();
  for (const property of root.children ?? []) {
    const [keyNode, valueNode] = property.children ?? [];
    if (!keyNode || !valueNode) continue;
    const name = String(keyNode.value);
    if (seen.has(name)) warnings.push({ ...placeOf(text, keyNode.offset), name, reason: `${name} is in the file twice; the last one counts.` });
    seen.set(name, valueNode);
  }
  for (const [name, node] of seen) {
    if (name === SCHEMA_KEY) continue;
    const spec = SETTINGS.find((s) => s.name === name);
    const at = placeOf(text, node.parent?.offset ?? node.offset);
    if (!spec) {
      warnings.push({ ...at, name, reason: `Filemark has no setting "${name}"; it is kept in the file but does nothing.${nearName(name)}` });
      continue;
    }
    try {
      spec.write(stored, valueFrom(spec, nodeValue(node)));
    } catch (err) {
      warnings.push({ ...at, name, reason: `${(err as Error).message} This value is left out.` });
      spec.write(stored, spec.read(lastGood));
    }
  }
  return { ok: true, errors: [], warnings, stored };
}

function nodeValue(node: Node): unknown {
  return getNodeValue(node);
}

function nearName(name: string): string {
  const head = name.split(".")[0]!.toLowerCase();
  const near = SETTINGS.filter((s) => s.name.startsWith(`${head}.`) || s.name === head).map((s) => s.name);
  return near.length ? ` Names near it: ${near.slice(0, 6).join(", ")}.` : " See every name: filemark settings list";
}

function readableParseError(e: ParseError): string {
  const words: Record<string, string> = {
    InvalidSymbol: "Something here is not JSON.",
    InvalidNumberFormat: "This number is not written right.",
    PropertyNameExpected: "A name in double quotes is missing here.",
    ValueExpected: "A value is missing here.",
    ColonExpected: "A colon (:) is missing here.",
    CommaExpected: "A comma is missing here.",
    CloseBraceExpected: "A closing } is missing.",
    CloseBracketExpected: "A closing ] is missing.",
    EndOfFileExpected: "There is more after the closing }.",
    InvalidCommentToken: "This comment is not closed.",
    UnexpectedEndOfComment: "This comment is not closed.",
    UnexpectedEndOfString: "This text has no closing quote.",
    UnexpectedEndOfNumber: "This number ends too early.",
    InvalidUnicode: "This \\u escape is not right.",
    InvalidEscapeCharacter: "This \\ escape is not right.",
    InvalidCharacter: "This text has a character JSON does not allow (a line break or tab inside quotes).",
  };
  const code = printParseErrorCode(e.error);
  return words[code] ?? code;
}

/** The settings that differ from the default, as the file writes them. */
export function changedValues(stored: Stored): Map<string, FileValue> {
  const fresh = defaults();
  const values = new Map<string, FileValue>();
  for (const spec of SETTINGS) {
    const value = spec.read(stored);
    if (value !== spec.read(fresh)) values.set(spec.name, fileValue(spec, value));
  }
  return values;
}

/** Indent and line ends as the file has them, so an edit fits in. */
function formattingOf(text: string): FormattingOptions {
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
  return { insertSpaces: !indent.includes("\t"), tabSize: indent.includes("\t") ? 1 : indent.length, eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

/**
 * The text with some values set (or, undefined, taken out), every comment,
 * other line and the order kept. The text must read as an object.
 */
export function editSettingsText(text: string, changes: Map<string, FileValue | undefined>): string {
  let next = text;
  const formattingOptions = formattingOf(text);
  for (const [name, value] of changes) {
    next = value === undefined ? withoutName(next, name) : applyEdits(next, modify(next, [name], value, { formattingOptions }));
  }
  return next;
}

/** Where the next token starts after `at`, past spaces and comments. */
function nextToken(text: string, at: number): number {
  let i = at;
  while (i < text.length) {
    if (/\s/.test(text[i]!)) i++;
    else if (text.startsWith("//", i)) i = text.includes("\n", i) ? text.indexOf("\n", i) : text.length;
    else if (text.startsWith("/*", i)) i = text.includes("*/", i + 2) ? text.indexOf("*/", i + 2) + 2 : text.length;
    else return i;
  }
  return i;
}

/** A range grown to its whole lines when nothing else is on them. */
function wholeLines(text: string, start: number, end: number): [number, number] {
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const lineEnd = text.includes("\n", end) ? text.indexOf("\n", end) : text.length;
  if (text.slice(lineStart, start).trim() || text.slice(end, lineEnd).trim()) return [start, end];
  return [lineStart, Math.min(lineEnd + 1, text.length)];
}

/**
 * Takes a name out with its comma, and its line when nothing else is on it.
 * Unlike jsonc-parser's own removal, a comment above it stays: it may be
 * about the lines that follow.
 */
function withoutName(text: string, name: string): string {
  for (;;) {
    const props = parseTree(text, [], { allowTrailingComma: true })?.children ?? [];
    const i = props.findIndex((p) => p.children?.[0]?.value === name);
    if (i < 0) return text;
    const prop = props[i]!;
    const end = prop.offset + prop.length;
    const after = nextToken(text, end);
    const cut = (ranges: [number, number][]): string =>
      ranges.sort((a, b) => b[0] - a[0]).reduce((t, [from, to]) => t.slice(0, from) + t.slice(to), text);
    if (text[after] === ",") {
      text = cut([wholeLines(text, prop.offset, after + 1)]);
      continue;
    }
    const before = props[i - 1];
    const comma = before ? nextToken(text, before.offset + before.length) : -1;
    text = cut([wholeLines(text, prop.offset, end), ...(before && text[comma] === "," ? [[comma, comma + 1] as [number, number]] : [])]);
  }
}

/** A new file: what it is, where every setting is described, and the values. */
export function newSettingsText(home: string, values: Map<string, FileValue>): string {
  const header = [
    "// Filemark settings. Only values that differ from the default are here;",
    "// a saved change applies at once in every window.",
    "// Every setting, what it does, its values and its default:",
    `//   ${schemaPath(home)}`,
    "//   or: filemark settings list",
    "",
  ].join("\n");
  const base = `${header}{\n  "${SCHEMA_KEY}": "./${SCHEMA_FILE}"\n}\n`;
  return editSettingsText(base, values);
}

/** The JSON schema of the file, from the one list of settings: editors complete and check it. */
export function settingsSchema(): object {
  const fresh = defaults();
  const properties: Record<string, object> = { [SCHEMA_KEY]: { type: "string", description: "Where editors find this schema." } };
  for (const spec of SETTINGS) {
    const { kind } = spec;
    const def = fileValue(spec, spec.read(fresh));
    const lines = [spec.summary];
    let shape: object;
    switch (kind.type) {
      case "on-off":
        shape = { type: "boolean" };
        lines.push("true or false.");
        break;
      case "number":
        shape = { type: "number", minimum: kind.min, maximum: kind.max };
        lines.push(`From ${kind.min} to ${kind.max}, in steps of ${kind.step}.`);
        break;
      case "choice": {
        const about = kind.about ?? {};
        shape = { type: "string", enum: [...kind.choices], enumDescriptions: kind.choices.map((c) => about[c] ?? "") };
        lines.push(`One of: ${kind.choices.map((c) => (about[c] ? `${c} (${about[c]})` : c)).join(", ")}.`);
        break;
      }
      case "key": {
        const examples = [...new Set([def, "Cmd+Shift+F", "Option+Cmd+J", "off"])];
        shape = { type: "string", examples };
        lines.push(`A key with its modifiers, such as "Cmd+Shift+F", "Option+Cmd+J", "Ctrl+Tab" or "]"; "off" for none.`);
        break;
      }
      case "accounts":
        shape = { type: "object", additionalProperties: { type: "string" }, examples: [{ acme: "work-login" }] };
        lines.push('Owner to account: { "acme": "work-login" }. On another host: { "git.example.com/acme": "work-login" }.');
        break;
      case "hosts":
        shape = { type: "array", items: { type: "string" }, examples: [["git.example.com"]] };
        lines.push('A list of host names: ["git.example.com"].');
        break;
    }
    lines.push(`Default: ${JSON.stringify(def)}.`);
    properties[spec.name] = { ...shape, default: def, description: lines.join(" ") };
  }
  return {
    $schema: "http://json-schema.org/draft-07/schema#",
    title: "Filemark settings",
    description: `Filemark's settings.jsonc: only the values that differ from the default. Made by Filemark ${typeof __VERSION__ === "string" ? __VERSION__ : "dev"}; rewritten when that changes.`,
    type: "object",
    properties,
    // Editors mark an unknown name; Filemark keeps it and warns.
    additionalProperties: false,
  };
}

/**
 * Writes the text in place of the file: to a new file next to it, then
 * renamed, so a crash leaves the old or the new one. A link (to a dotfiles
 * folder) stays a link: the file it points to gets the text.
 */
function writeText(path: string, text: string): void {
  const target = existsSync(path) ? realpathSync(path) : path;
  const temp = join(dirname(target), `.${basename(target)}.${process.pid}.${Date.now()}.tmp`);
  const mode = existsSync(target) ? statSync(target).mode : 0o644;
  try {
    writeFileSync(temp, text, { mode });
    renameSync(temp, target);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

/** The file's text, or null when there is none. */
function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * The first start of this version: the settings 0.1.1 kept in its shelf go
 * into a new settings.jsonc. The shelf stays as it was (0.1.1 started again
 * reads it) and a copy of it is kept next to it.
 */
export function moveOldSettings(home: string): void {
  const path = settingsPath(home);
  if (existsSync(path) || lstatExists(path)) return;
  const shelfPath = join(home, "storage", "global.json");
  let shelf: Record<string, unknown> = {};
  const old = readText(shelfPath);
  if (old !== null) {
    try {
      shelf = JSON.parse(old) as Record<string, unknown>;
    } catch {
      /* an unreadable shelf: the state files keep it aside; start from the defaults */
    }
    const copy = join(home, OLD_SHELF_COPY);
    if (!existsSync(copy)) copyFileSync(shelfPath, copy);
  }
  mkdirSync(home, { recursive: true });
  writeText(path, newSettingsText(home, changedValues(readStored(shelf))));
}

const parseShelf = (text: string | null): Record<string, unknown> | null => {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * 0.1.1 started again after the move keeps writing its old shelf. At the next
 * start of this version, what it changed since the copy was taken comes into
 * settings.jsonc, unless settings.jsonc changed that value too: then the file
 * wins. Either way it is said, never done silently. The copy is then brought
 * up to date, so each change is taken once.
 */
export function takeOldChanges(home: string): string[] {
  const shelfPath = join(home, "storage", "global.json");
  const copyPath = join(home, OLD_SHELF_COPY);
  const shelfText = readText(shelfPath);
  const copyText = readText(copyPath);
  if (shelfText === null || copyText === null || shelfText === copyText) return [];
  const now = parseShelf(shelfText);
  const then = parseShelf(copyText);
  if (!now || !then) return [];
  const [oldNow, oldThen] = [readStored(now), readStored(then)];
  const changed = SETTINGS.filter((spec) => JSON.stringify(spec.read(oldNow)) !== JSON.stringify(spec.read(oldThen)));
  if (!changed.length) {
    writeText(copyPath, shelfText);
    return [];
  }
  const path = settingsPath(home);
  const text = readText(path) ?? newSettingsText(home, new Map());
  const file = readSettingsText(text, defaults());
  const shown = (spec: SettingSpec, value: SettingValue) => JSON.stringify(fileValue(spec, value));
  if (!file.ok) {
    return [`Filemark 0.1.1 was used after the move and changed ${changed.map((s) => s.name).join(", ")}. settings.jsonc can't be read, so these were not taken in; they will be at the next start after it is fixed.`];
  }
  const fresh = defaults();
  const take = new Map<string, FileValue | undefined>();
  const taken: string[] = [];
  const kept: string[] = [];
  for (const spec of changed) {
    const value = spec.read(oldNow);
    if (JSON.stringify(spec.read(file.stored)) === JSON.stringify(spec.read(oldThen))) {
      take.set(spec.name, value === spec.read(fresh) ? undefined : fileValue(spec, value));
      taken.push(`${spec.name} = ${shown(spec, value)}`);
    } else {
      kept.push(`${spec.name} (settings.jsonc has ${shown(spec, spec.read(file.stored))}, 0.1.1 has ${shown(spec, value)})`);
    }
  }
  if (take.size) writeText(path, editSettingsText(text, take));
  writeText(copyPath, shelfText);
  const notes: string[] = [];
  if (taken.length) notes.push(`Taken into settings.jsonc from Filemark 0.1.1, used after the move: ${taken.join(", ")}.`);
  if (kept.length) notes.push(`Changed in both Filemark 0.1.1 and settings.jsonc; the file's value stays: ${kept.join("; ")}.`);
  return notes;
}

/** A link whose file is gone still counts as there: it is never replaced. */
function lstatExists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** The settings the file gives, for a reader without the app (the command line). */
export function readSettingsFile(home: string): { stored: Stored; check: SettingsCheck } {
  const path = settingsPath(home);
  const text = readText(path);
  if (text === null) {
    // Not moved yet: 0.1.1's shelf, as the app will move it.
    let shelf: Record<string, unknown> = {};
    try {
      shelf = JSON.parse(readFileSync(join(home, "storage", "global.json"), "utf8")) as Record<string, unknown>;
    } catch {
      /* none yet: the defaults */
    }
    return { stored: readStored(shelf), check: { path, ok: true, errors: [], warnings: [] } };
  }
  const read = readSettingsText(text, defaults());
  return { stored: read.stored, check: { path, ok: read.ok, errors: read.errors, warnings: read.warnings } };
}

const RELOAD_DELAY_MS = 80;
const POLL_MS = 2000;

/**
 * The settings in use, kept with the file: read at the start, again whenever
 * the file changes on disk (also when an editor saves by putting a new file
 * in its place), and written for the app and the command line.
 */
export class SettingsFile {
  stored: Stored;
  /** What this start did to the file by itself, said to the user once. */
  private notes: string[] = [];
  private check: SettingsCheck;
  private text: string | null = null;
  private watchers: FSWatcher[] = [];
  private timer: NodeJS.Timeout | null = null;
  private readonly poll = (): void => this.reload();
  /** A save of the whole file from the editor, under way. */
  private saving: Promise<void> | null = null;
  /** App writes that came while the editor saved, made right after it; each
   *  caller hears whether its change was written. */
  private waiting: { values: Map<SettingSpec, SettingValue>; told: { done: () => void; failed: (err: unknown) => void }[] } | null = null;

  constructor(
    readonly home: string,
    /** Called after the file's text changed: values, problems, or only comments. */
    private readonly changed: (parts: (keyof Stored)[]) => void,
    /** For the filemark command with the app closed: reads the file as the app
     *  would, and never moves, writes or watches anything. */
    private readonly readOnly = false,
  ) {
    if (readOnly) {
      const { stored, check } = readSettingsFile(home);
      this.stored = stored;
      this.check = check;
      return;
    }
    moveOldSettings(home);
    this.notes = takeOldChanges(home);
    writeSchema(home);
    this.stored = lastGoodOf(home);
    this.check = { path: this.path, ok: true, errors: [], warnings: [] };
    this.reload();
    this.watch();
  }

  get path(): string {
    return settingsPath(this.home);
  }

  status(): SettingsCheck {
    return this.notes.length ? { ...this.check, notes: this.notes } : this.check;
  }

  /** Reads the file again; tells what changed. */
  reload(): void {
    let text: string | null;
    try {
      text = readText(this.path);
    } catch (err) {
      this.check = { path: this.path, ok: false, errors: [{ line: 1, column: 1, reason: `Filemark can't read the file: ${(err as Error).message}` }], warnings: [] };
      this.changed([]);
      return;
    }
    if (text === this.text) return;
    this.text = text;
    const before = this.stored;
    // A file taken away: the defaults, as a new file would have them.
    const read = readSettingsText(text ?? "{}", text === null ? defaults() : this.stored);
    this.stored = read.stored;
    if (read.ok && text !== null) keepLastGood(this.home, text);
    this.check = { path: this.path, ok: read.ok, errors: read.errors, warnings: read.warnings };
    const parts = (["theme", "settings"] as const).filter((p) => JSON.stringify(before[p]) !== JSON.stringify(this.stored[p]));
    // Told also when only a comment changed: a window holding the file with
    // unsaved text must show that the disk has another text now.
    this.changed([...parts]);
  }

  /**
   * Sets values by their setting (the value as `spec.read` gives it); a
   * default takes the name out. Reads the file from disk first, so a change
   * made in an editor a moment ago stays, and never writes over a file it
   * can't read. Done once the file holds the change: at once, or after an
   * editor's save that is under way.
   */
  write(values: Map<SettingSpec, SettingValue>): Promise<void> {
    if (this.readOnly) throw new Error(`A command that only reads tried to change ${this.path}.`);
    const text = readText(this.path) ?? newSettingsText(this.home, new Map());
    const now = readSettingsText(text, this.stored);
    if (!now.ok) {
      const first = now.errors[0]!;
      throw new UserError("invalid", `${this.path} has a mistake at line ${first.line}, column ${first.column}: ${first.reason} Filemark does not write over it; fix it first (filemark settings check).`);
    }
    // The editor's save checks the file's version, then puts its text in place:
    // a write in between would be lost. This one waits for it, in order.
    if (this.saving) {
      return new Promise<void>((done, failed) => {
        this.waiting = { values: new Map([...(this.waiting?.values ?? []), ...values]), told: [...(this.waiting?.told ?? []), { done, failed }] };
      });
    }
    const fresh = defaults();
    const changes = new Map<string, FileValue | undefined>();
    for (const [spec, value] of values) {
      const isDefault = value === spec.read(fresh);
      // Already so in the file: leave the line as the person wrote it.
      if (spec.read(now.stored) === value && hasName(text, spec.name) !== isDefault && !now.warnings.some((w) => w.name === spec.name)) continue;
      changes.set(spec.name, isDefault ? undefined : fileValue(spec, value));
    }
    if (changes.size) writeText(this.path, editSettingsText(text, changes));
    this.text = null;
    this.reload();
    return Promise.resolve();
  }

  /**
   * Runs a save of the whole file (the editor's) with no other write in
   * between: saves wait for each other, and app writes made meanwhile follow
   * it, on top of the saved text.
   */
  async exclusive<T>(save: () => Promise<T>): Promise<T> {
    while (this.saving) await this.saving;
    let done = (): void => {};
    this.saving = new Promise<void>((resolve) => (done = resolve));
    try {
      return await save();
    } finally {
      this.saving = null;
      done();
      const waiting = this.waiting;
      this.waiting = null;
      if (waiting) {
        try {
          void this.write(waiting.values);
          for (const { done } of waiting.told) done();
        } catch (err) {
          // The saved text has a mistake now: the change can't go on top. Its
          // caller fails, and the Settings tab shows it with the file's problems.
          const reason = `A setting changed while the file was saved was not written: ${(err as Error).message}`;
          this.check = { ...this.check, ok: false, errors: [{ line: 1, column: 1, reason }, ...this.check.errors] };
          this.changed([]);
          for (const { failed } of waiting.told) failed(err);
        }
      }
    }
  }

  /** A whole part as the window keeps it; null puts it back to the defaults. */
  writePart(part: keyof Stored, value: unknown): Promise<void> {
    const next = readStored({ theme: this.stored.theme, settings: this.stored.settings, [part]: value });
    return this.write(new Map(SETTINGS.filter((s) => s.part === part).map((s) => [s, s.read(next)])));
  }

  /** Watches the folder (an editor may replace the file) and, for a link, the folder of the file it points to. */
  private watch(): void {
    const places = new Map<string, string>([[dirname(this.path), basename(this.path)]]);
    try {
      const real = realpathSync(this.path);
      places.set(dirname(real), basename(real));
    } catch {
      /* no file yet */
    }
    // The folder events can come late or not at all (a network disk, a busy
    // Mac): a look at the file every few seconds catches what they miss.
    watchFile(this.path, { interval: POLL_MS, persistent: false }, this.poll);
    for (const [dir, name] of places) {
      try {
        const watcher = watch(dir, { persistent: false }, (_event, file) => {
          if (file !== null && file !== name) return;
          if (this.timer) clearTimeout(this.timer);
          this.timer = setTimeout(() => this.reload(), RELOAD_DELAY_MS);
          this.timer.unref();
        });
        watcher.on("error", () => watcher.close());
        this.watchers.push(watcher);
      } catch {
        /* a folder that can't be watched: changes show at the next start */
      }
    }
  }

  close(): void {
    unwatchFile(this.path, this.poll);
    for (const w of this.watchers) w.close();
    if (this.timer) clearTimeout(this.timer);
  }
}

function hasName(text: string, name: string): boolean {
  const root = parseTree(text, [], { allowTrailingComma: true });
  return Boolean(root?.children?.some((p) => p.children?.[0]?.value === name));
}

function lastGoodOf(home: string): Stored {
  const text = readText(join(home, LAST_GOOD));
  const read = text === null ? null : readSettingsText(text, defaults());
  return read?.ok ? read.stored : defaults();
}

function keepLastGood(home: string, text: string): void {
  const path = join(home, LAST_GOOD);
  try {
    if (readText(path) === text) return;
    mkdirSync(dirname(path), { recursive: true });
    writeText(path, text);
  } catch {
    /* only a help for the next start */
  }
}

/** The schema next to the file, new whenever this version's list differs. */
function writeSchema(home: string): void {
  const text = `${JSON.stringify(settingsSchema(), null, 2)}\n`;
  if (readText(schemaPath(home)) !== text) writeText(schemaPath(home), text);
}

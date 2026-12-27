import type * as Api from "monaco-editor/editor";
import { createScanner, getLocation } from "jsonc-parser/lib/esm/main.js";
import { SETTINGS_FILE_ADDRESS } from "../../shared/settingsAddress";

/**
 * Completion and hover for settings.jsonc, from the schema main writes from
 * the one list of settings. Without Monaco's JSON worker, which is far larger
 * than this: jsonc-parser says where the cursor is, the schema says the rest.
 */

interface Property {
  description?: string;
  default?: unknown;
  enum?: unknown[];
  /** A line for each of `enum`, as VS Code reads them. */
  enumDescriptions?: string[];
  type?: string;
  minimum?: number;
  maximum?: number;
  examples?: unknown[];
}

export interface Schema {
  properties: Record<string, Property>;
}

/** One suggestion, in offsets of the text, so it can be checked without an editor. */
export interface SettingsSuggestion {
  kind: "name" | "value";
  label: string;
  detail?: string;
  documentation?: string;
  /** What Monaco matches the typed text against: it has the quote when the typed text does. */
  filterText: string;
  insertText: string;
  /** The typed text from `start` to the cursor is what is filtered; up to `end` is replaced. */
  start: number;
  end: number;
  /** Where the member before needs the comma it lacks. */
  commaAt?: number;
}

const SETTINGS_PATH = `/${SETTINGS_FILE_ADDRESS.folderId}/${SETTINGS_FILE_ADDRESS.relPath}`;
const isSettings = (model: Api.editor.ITextModel): boolean => model.uri.path === SETTINGS_PATH;

/** What a setting allows, in one line. */
function allowed(p: Property): string {
  if (p.enum) return p.enum.map((v) => JSON.stringify(v)).join(", ");
  if (p.type === "boolean") return "true, false";
  if (p.type === "number") return `${p.minimum} to ${p.maximum}`;
  return p.examples ? p.examples.map((v) => JSON.stringify(v)).join(", ") : "";
}

/** The values offered for a setting, each with why it is there. */
function valuesOf(p: Property): { value: unknown; detail?: string }[] {
  const about = (v: unknown, i: number): string | undefined => [v === p.default && "default", p.enumDescriptions?.[i]].filter(Boolean).join(" · ") || undefined;
  if (p.enum) return p.enum.map((value, i) => ({ value, detail: about(value, i) }));
  if (p.type === "boolean") return [true, false].map((value) => ({ value, detail: about(value, -1) }));
  if (p.type === "number") {
    const marked = [
      [p.default, "default"],
      [p.minimum, "lowest"],
      [p.maximum, "highest"],
    ] as const;
    const seen = new Map<unknown, string[]>();
    for (const [v, why] of marked) if (v !== undefined) seen.set(v, [...(seen.get(v) ?? []), why]);
    return [...seen].map(([value, why]) => ({ value, detail: why.join(" · ") }));
  }
  const examples = p.examples ?? (p.default !== undefined ? [p.default] : []);
  return examples.map((value) => ({ value, detail: about(value, -1) }));
}

/** A token of the text by what it reads: jsonc-parser's kinds are const enums, out of reach here. */
interface Token {
  text: string;
  start: number;
  end: number;
}

const isComment = (t: Token): boolean => t.text.startsWith("//") || t.text.startsWith("/*");
const isTrivia = (t: Token): boolean => isComment(t) || t.text.trim() === "";
const isString = (t: Token): boolean => t.text.startsWith('"');
/** A string with no closing quote on its line. */
const isOpen = (t: Token): boolean => isString(t) && !/^"(?:[^"\\]|\\.)*"$/.test(t.text);

function tokens(text: string): Token[] {
  const scanner = createScanner(text, false);
  const all: Token[] = [];
  // scan() gives the end kind once the text is read, and then the length is 0.
  for (scanner.scan(); scanner.getTokenLength() > 0; scanner.scan()) {
    const start = scanner.getTokenOffset();
    const end = start + scanner.getTokenLength();
    all.push({ text: text.slice(start, end), start, end });
  }
  return all;
}

/** The token the cursor is typing in, if any; null when it is in a comment. */
function typedToken(all: Token[], offset: number): Token | undefined | null {
  for (const t of all) {
    if (t.start >= offset) return undefined;
    if (isComment(t)) {
      if (offset <= t.end) return null;
      continue;
    }
    if (isTrivia(t)) continue;
    // Right after a closed string is outside it; an open one runs to the line end.
    const inside = isString(t) && !isOpen(t) ? offset < t.end : offset <= t.end;
    if (inside) return t;
  }
  return undefined;
}

/**
 * The names or values to offer at `offset` of `text`. Accepting one leaves the
 * file valid: it replaces the whole word typed, quotes too, and adds the comma
 * the member before or after needs.
 */
export function settingsSuggestions(text: string, offset: number, schema: Schema): SettingsSuggestion[] {
  const all = tokens(text);
  const typed = typedToken(all, offset);
  if (typed === null) return [];
  const start = typed?.start ?? offset;
  const end = typed?.end ?? offset;
  const quoted = text[start] === '"' && start < offset;
  const solidBefore = (at: number): Token | undefined => all.filter((t) => t.end <= at && !isTrivia(t)).at(-1);
  const before = solidBefore(start);
  const after = all.find((t) => t.start >= end && !isTrivia(t));
  // Another member follows: this one needs a comma after it.
  const tail = after === undefined || [",", "}", "]"].includes(after.text) ? "" : ",";

  const where = getLocation(text, offset);
  const needsComma = before !== undefined && !["{", ",", ":"].includes(before.text);
  // On a new line after a member that lacks its comma, jsonc-parser still
  // reads the cursor as in that member's value; it is a new name.
  const newMember = needsComma && /\n/.test(text.slice(before.end, start));
  if (where.isAtPropertyKey || where.path.length === 0 || newMember) {
    const rest = text.slice(0, start) + text.slice(end);
    const present = new Set([...rest.matchAll(/"([^"]+)"\s*:/g)].map((m) => m[1]));
    const hasValue = after?.text === ":";
    return Object.entries(schema.properties)
      .filter(([name]) => name !== "$schema" && !present.has(name))
      .map(([name, p]) => ({
        kind: "name",
        label: name,
        detail: allowed(p),
        documentation: p.description,
        filterText: quoted ? `"${name}"` : name,
        insertText: hasValue ? `"${name}"` : `"${name}": ${JSON.stringify(p.default)}${tail}`,
        start,
        end,
        commaAt: needsComma ? before.end : undefined,
      }));
  }
  if (where.path.length !== 1) return [];
  const p = schema.properties[String(where.path[0])];
  if (!p) return [];
  // A member typed by hand after one that lacks its comma: the comma goes before this member's name.
  const name = before?.text === ":" ? solidBefore(before.start) : undefined;
  const aboveName = name && solidBefore(name.start);
  const commaAt = aboveName && !["{", ","].includes(aboveName.text) ? aboveName.end : undefined;
  return valuesOf(p).map(({ value, detail }) => ({
    kind: "value",
    label: JSON.stringify(value),
    detail,
    documentation: p.description,
    filterText: quoted ? `"${String(value)}"` : String(value),
    insertText: `${JSON.stringify(value)}${tail}`,
    start,
    end,
    commaAt,
  }));
}

/** Letters, digits and the marks of setting names: typing any of them asks again, as the editor's own word suggestions are off. */
const TYPED = [..."abcdefghijklmnopqrstuvwxyz"].flatMap((c) => [c, c.toUpperCase()]).concat([..."0123456789", ".", "-", "+"]);

export function registerSettingsHelp(monaco: typeof Api, schema: Schema): Api.IDisposable[] {
  const completion = monaco.languages.registerCompletionItemProvider("json", {
    triggerCharacters: ['"', ":", " ", ...TYPED],
    provideCompletionItems(model, position, context) {
      if (!isSettings(model)) return { suggestions: [] };
      const text = model.getValue();
      const offset = model.getOffsetAt(position);
      // A space asks only right after a colon: elsewhere it is just a space.
      if (context.triggerCharacter === " " && !/:\s*$/.test(text.slice(0, offset))) return { suggestions: [] };
      const at = (o: number): Api.IPosition => model.getPositionAt(o);
      const range = (from: number, to: number): Api.Range => {
        const a = at(from);
        const b = at(to);
        return new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column);
      };
      return {
        suggestions: settingsSuggestions(text, offset, schema).map((s, i) => ({
          label: s.label,
          kind: s.kind === "name" ? monaco.languages.CompletionItemKind.Property : monaco.languages.CompletionItemKind.Value,
          detail: s.detail,
          documentation: s.documentation,
          filterText: s.filterText,
          insertText: s.insertText,
          sortText: s.kind === "value" ? String(i).padStart(3, "0") : undefined,
          range: range(s.start, s.end),
          additionalTextEdits: s.commaAt === undefined ? undefined : [{ range: range(s.commaAt, s.commaAt), text: "," }],
        })),
      };
    },
  });

  const hover = monaco.languages.registerHoverProvider("json", {
    provideHover(model, position) {
      if (!isSettings(model)) return null;
      const where = getLocation(model.getValue(), model.getOffsetAt(position));
      const name = where.path[0];
      const p = typeof name === "string" ? schema.properties[name] : undefined;
      if (!p || !where.previousNode) return null;
      const node = where.previousNode;
      const start = model.getPositionAt(node.offset);
      const end = model.getPositionAt(node.offset + node.length);
      return {
        range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
        contents: [{ value: `**${name}**` }, { value: p.description ?? "" }, ...(allowed(p) ? [{ value: `Allowed: ${allowed(p)}` }] : [])],
      };
    },
  });

  return [completion, hover];
}

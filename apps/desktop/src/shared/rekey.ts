import type { FileAddress } from "./contract";

/**
 * A file or folder that now has another address. Everything Filemark keeps
 * about a file (tabs, stars, notes, folds, read marks, revisions) is stored
 * under its id `${folderId}:${relPath}`, inside keys like `folds:<id>` and
 * values like the recent list. `rekey` moves all of it to the new address.
 */
export interface AddressMove {
  from: FileAddress;
  to: FileAddress;
  /** A folder moves everything below it too. */
  folder: boolean;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** What follows the id of a moved folder. One that is now a folder of the
 *  project itself has the path "", and nothing comes before its files. */
const below = (m: AddressMove, rest: string): string => (m.to.relPath === "" ? rest.replace(/^\//, "") : rest);

/** The new id for one id, or the same one when no move touches it. */
export function moveId(id: string, moves: AddressMove[]): string {
  for (const m of moves) {
    const from = `${m.from.folderId}:${m.from.relPath}`;
    const to = `${m.to.folderId}:${m.to.relPath}`;
    if (id === from) return to;
    if (m.folder && id.startsWith(`${from}/`)) return to + below(m, id.slice(from.length));
  }
  // A tab that holds other ids, one per line (a compare tab, shared/pages.ts), follows them.
  return id.includes("\n") ? rekeyText(id, moves) : id;
}

/** What keys put around an id: `folds:<id>`, `left\n<id>` (editing sides). */
const BOUNDS = new Set([":", "\n"]);

/**
 * Ids inside a longer text: at the start or after ":" or a line break, and
 * ending at the end, at one of those or, for a folder, going on below it.
 * Folder ids are random, so a match is never a word someone wrote.
 */
export function rekeyText(text: string, moves: AddressMove[]): string {
  let out = text;
  for (const m of moves) {
    const from = `${m.from.folderId}:${m.from.relPath}`;
    if (!out.includes(from)) continue;
    const to = `${m.to.folderId}:${m.to.relPath}`;
    let result = "";
    let at = 0;
    for (let i = out.indexOf(from); i >= 0; i = out.indexOf(from, i + 1)) {
      const before = i === 0 || BOUNDS.has(out[i - 1]!);
      const next = out[i + from.length];
      const after = next === undefined || BOUNDS.has(next) || (m.folder && next === "/");
      if (!before || !after || i < at) continue;
      result += out.slice(at, i) + to;
      at = i + from.length;
      if (next === "/") at += 1 - below(m, "/").length;
    }
    out = result + out.slice(at);
  }
  return out;
}

const isAddress = (v: Record<string, unknown>): v is Record<string, unknown> & FileAddress =>
  typeof v.folderId === "string" && typeof v.relPath === "string";

/** A copy of any stored value with every id and address moved. */
export function rekey<T>(value: T, moves: AddressMove[]): T {
  if (moves.length === 0) return value;
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return rekeyText(v, moves);
    if (Array.isArray(v)) return v.map(walk);
    if (!isObject(v)) return v;
    const out: Record<string, unknown> = Object.create(Object.getPrototypeOf(v) as object | null) as Record<string, unknown>;
    // What moved wins over something old left under the new name.
    const movedHere = new Set<string>();
    for (const [key, item] of Object.entries(v)) {
      const next = rekeyText(key, moves);
      if (next !== key) movedHere.add(next);
      else if (movedHere.has(key)) continue;
      out[next] = walk(item);
    }
    if (isAddress(v)) {
      const [folderId, ...rest] = moveId(`${v.folderId}:${v.relPath}`, moves).split(":");
      out.folderId = folderId;
      out.relPath = rest.join(":");
    }
    return out;
  };
  return walk(value) as T;
}
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ChangeKind, KeptNote, ReviewState } from "../../shared/requests/review";

/** What Filemark keeps per project for reviews and changes, in review/<project>.json. */

/** A file as it was last looked at. */
export interface Seen {
  /** Name of the text before the waiting change (or of the text now, when
   *  nothing waits). "": there was no file. null: no text is kept. */
  base: string | null;
  size: number;
  mtimeMs: number;
  /** Set while a change waits. */
  kind?: ChangeKind;
  since?: number;
  /** Name of the text on disk when it was last read; finds a renamed file. */
  now?: string;
  /** The change came with many others (their common name) and was not read. */
  together?: number;
  /**
   * The kept text is not the exact text: Filemark before version 2 of this
   * file kept it without its BOM and with "\r\n" turned into "\n" (see
   * looseText). Such a file is compared in that form until its text is kept again.
   */
  loose?: true;
}

export interface Decided {
  id: string;
  action: "accepted" | "rejected";
  file: string;
  at: number;
  /** Texts before and after, as in `Seen.base`: of the kept text for accept, of the disk for reject. */
  from: string | null;
  to: string | null;
  undone?: true;
  /** Its texts are loose (see Seen.loose): kept before version 2. */
  loose?: true;
  pieces: { line: number; before: string[]; after: string[] }[];
}

export interface ReviewRecord {
  id: string;
  files: string[];
  message: string;
  at: number;
  state: ReviewState;
  doneAt?: number;
  answer?: string;
  cleared?: true;
}

export interface ReviewData {
  /** 2: kept texts are exact, with their BOM and line endings. */
  version: 2;
  /** Folder id: when its files were last looked at. A folder not in here is new, and nothing in it is a change. */
  folders: Record<string, number>;
  seen: Record<string, Seen>;
  notes: Record<string, KeptNote[]>;
  requests: ReviewRecord[];
  decided: Decided[];
  /** File id: changes up to this time were taken out of "Needs you". */
  cleared: Record<string, number>;
}

export const emptyReview = (): ReviewData => ({ version: 2, folders: {}, seen: {}, notes: {}, requests: [], decided: [], cleared: {} });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Leaves out what it can't read, so one odd entry never costs the notes. */
export function readReview(raw: unknown, skip: (what: string) => void): ReviewData | null {
  if (!isObject(raw)) return null;
  const table = <T>(name: string, fits: (v: unknown) => boolean): Record<string, T> => {
    const from = raw[name];
    const out = Object.create(null) as Record<string, T>;
    if (from === undefined) return out;
    if (!isObject(from)) return skip(name), out;
    for (const [id, v] of Object.entries(from)) if (fits(v)) out[id] = v as T;
      else skip(`${name} of ${id}`);
    return out;
  };
  const list = <T>(name: string, fits: (v: Record<string, unknown>) => boolean): T[] => {
    const from = raw[name];
    if (from === undefined) return [];
    if (!Array.isArray(from)) return skip(name), [];
    return from.filter((v, i): v is T => (isObject(v) && fits(v)) || (skip(`${name} ${i + 1}`), false));
  };
  const number = (v: unknown): boolean => typeof v === "number";
  const seen = table<Seen>("seen", (v) => isObject(v) && (v.base === null || typeof v.base === "string") && number(v.size) && number(v.mtimeMs));
  const decided = list<Decided>("decided", (v) => typeof v.id === "string" && typeof v.file === "string" && Array.isArray(v.pieces) && number(v.at));
  if (raw.version !== 2) {
    for (const s of Object.values(seen)) if (s.base) s.loose = true;
    for (const d of decided) if (d.from || d.to) d.loose = true;
  }
  return {
    version: 2,
    folders: table("folders", number),
    seen,
    notes: table("notes", (v) => Array.isArray(v) && v.every((n) => isObject(n) && typeof n.id === "string" && typeof n.text === "string" && typeof n.quote === "string" && Array.isArray(n.replies))),
    requests: list("requests", (v) => typeof v.id === "string" && Array.isArray(v.files) && typeof v.state === "string" && number(v.at)),
    decided,
    cleared: table("cleared", number),
  };
}

/** After a folder left the project, or some of its files (`gone`) did. */
export function forgetFolder(data: ReviewData, folderId: string, gone: (relPath: string) => boolean = () => true): void {
  const out = (id: string): boolean => id.startsWith(`${folderId}:`) && gone(id.slice(folderId.length + 1));
  for (const table of [data.seen, data.notes, data.cleared] as Record<string, unknown>[]) for (const id of Object.keys(table)) if (out(id)) delete table[id];
  for (const r of data.requests) r.files = r.files.filter((id) => !out(id));
  data.requests = data.requests.filter((r) => r.files.length);
  data.decided = data.decided.filter((d) => !out(d.file));
}

/** A text as Filemark before version 2 kept it: no BOM, and "\r\n" as "\n" unless lines also ended in "\n" alone. */
export function looseText(exact: string): string {
  const text = exact.startsWith("\uFEFF") ? exact.slice(1) : exact;
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return crlf > 0 && lf === 0 ? text.replace(/\r\n/g, "\n") : text;
}

const NAME = /^[0-9a-f]{64}$/;

export const nameOf = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Kept texts of one project, each under the hash of its content, so equal texts are kept once. */
export class Texts {
  constructor(
    readonly dir: string,
    private readonly readOnly: boolean,
  ) {}

  keep(text: string): string {
    const name = nameOf(text);
    const path = join(this.dir, name);
    if (this.readOnly || statSync(path, { throwIfNoEntry: false })) return name;
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const temp = `${path}.tmp-${process.pid}`;
    writeFileSync(temp, text, { mode: 0o600 });
    renameSync(temp, path);
    return name;
  }

  /** Null when it is not kept any more, or was damaged. */
  read(name: string): string | null {
    if (!NAME.test(name)) return null;
    try {
      const text = readFileSync(join(this.dir, name), "utf8");
      return nameOf(text) === name ? text : null;
    } catch {
      return null;
    }
  }

  /** Removes texts nothing points at. */
  sweep(used: ReadonlySet<string>): void {
    let names: string[] = [];
    try {
      names = readdirSync(this.dir);
    } catch {
      return;
    }
    for (const name of names) if (!used.has(name)) rmSync(join(this.dir, name), { force: true });
  }

  remove(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

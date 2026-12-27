import type { Copied } from "./repo";

/** What github.json keeps of one copy. Never a token. */
export interface CopyRecord extends Copied {
  /** When GitHub last answered and the copy was made or checked, in ms. */
  updatedAt: number;
  /** When it was last asked, answered or not. */
  checkedAt: number;
  /** How it was reached: see `Via` in reach.ts. */
  via: string;
  problem: string | null;
  /** Files changed here, when that is what stopped the last update. */
  edits: number;
}

export interface GithubFile {
  version: 1;
  /** By the copy's path in Filemark's github folder. */
  copies: Record<string, CopyRecord>;
  /** Owner -> name of the gh account that could see its repositories. */
  owners: Record<string, string>;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const shelf = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

export const emptyGithub = (): GithubFile => ({ version: 1, copies: shelf(), owners: shelf() });

/** Nothing here can't be found again by asking GitHub, so odd parts are filled in. */
export function readGithubFile(raw: unknown): GithubFile | null {
  if (!isObject(raw)) return null;
  const file = emptyGithub();
  for (const [key, r] of Object.entries(isObject(raw.copies) ? raw.copies : {})) if (isObject(r)) file.copies[key] = readRecord(r);
  for (const [owner, name] of Object.entries(isObject(raw.owners) ? raw.owners : {})) if (typeof name === "string") file.owners[owner] = name;
  return file;
}

function readRecord(r: Record<string, unknown>): CopyRecord {
  const text = (v: unknown): string => (typeof v === "string" ? v : "");
  const number = (v: unknown): number => (typeof v === "number" ? v : 0);
  const collisions = shelf<string>();
  for (const [path, state] of Object.entries(isObject(r.collisions) ? r.collisions : {})) if (typeof state === "string") collisions[path] = state;
  return {
    commit: text(r.commit),
    collisions,
    pictures: r.pictures === true,
    updatedAt: number(r.updatedAt),
    checkedAt: number(r.checkedAt),
    via: text(r.via),
    problem: typeof r.problem === "string" ? r.problem : null,
    edits: number(r.edits),
  };
}

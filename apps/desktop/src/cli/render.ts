import { homedir } from "node:os";
import { NO_FOLDERS } from "../shared/noFolders";
import type { GithubFolderInfo } from "../shared/requests/github";

/** A project as the app describes it; see `describe` in src/main/commands/index.ts. */
export interface ProjectInfo {
  id: string;
  name: string;
  open: boolean;
  folders: { path: string; label: string; missing: boolean; only?: string[]; github?: FromGithub }[];
  created?: boolean;
  /** After a removal: which copy from GitHub was kept, and why. */
  kept?: string | null;
  wasOpen?: boolean;
}

/** What a folder from GitHub says of itself in a list. */
export type FromGithub = Pick<GithubFolderInfo, "repo" | "ref" | "refKind" | "dir" | "problem">;

/** "~/notes" for a path in the home folder. */
export const short = (path: string): string => {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
};

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

export function folderLines(p: ProjectInfo): string[] {
  if (p.folders.length === 0) return [`    (${NO_FOLDERS})`];
  return p.folders.map((f) => `    ${short(f.path)}${f.missing ? "  (not found)" : ""}${onlyText(f)}${githubText(f)}`);
}

/** The files a folder is limited to, when single files were added. */
export const onlyText = (f: { only?: string[] }): string => (f.only ? `  (only ${f.only.join(", ")})` : "");

/** "branch main", with a commit in its short form. */
export const refText = (g: Pick<GithubFolderInfo, "ref" | "refKind">): string => `${g.refKind} ${g.refKind === "commit" ? g.ref.slice(0, 7) : g.ref}`;

export const githubText = (f: { github?: FromGithub }): string =>
  f.github ? `  (from GitHub: ${[f.github.repo, f.github.dir].filter(Boolean).join("/")}, ${refText(f.github)}${f.github.problem ? "; not updated: filemark github list" : ""})` : "";

/** What a removal kept, on its own line. */
export const keptText = (p: { kept?: string | null }): string => (p.kept ? `\n${p.kept}` : "");

export const projectLines = (p: ProjectInfo): string => [`${p.open ? "●" : "○"} ${p.name}  ${p.id}`, ...folderLines(p)].join("\n");

export const addedText = (p: ProjectInfo): string =>
  `${p.created ? "Added" : "Already a project:"} ${p.name}${p.open ? " (open)" : ""}\n${folderLines(p).join("\n")}`;

/** Rows of text in columns, two spaces apart. */
export function columns(rows: string[][]): string {
  const widths = rows.reduce<number[]>((w, row) => row.map((cell, i) => Math.max(w[i] ?? 0, cell.length)), []);
  return rows.map((row) => row.map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(widths[i]!))).join("  ").trimEnd()).join("\n");
}

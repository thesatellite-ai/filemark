import { createHash } from "node:crypto";
import { fileId, type FileAddress, type Project } from "../../shared/contract";
import type { NeedRow } from "../../shared/requests/review";
import { READ_KEY } from "../../shared/shelfKeys";
import { isReadState } from "../../shared/unread";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { changedFiles, look } from "./changes";
import { changed } from "./events";
import { listReviews } from "./reviews";

/** "Needs you": what waits for the user in every project. Made from what is kept, so it is quick. */

/** Files named in a row for many files. */
const SHOWN = 20;
/** Projects looked at side by side. */
const AT_ONCE = 4;

/** Looks at the disk first: also projects without a window, once they have been open. */
export async function lookEverywhere(c: CommandContext): Promise<void> {
  const left = c.state.projects.filter((p) => c.windows.isOpen(p.id) || Object.keys(c.state.review(p.id).value.folders).length);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let p = left.shift(); p; p = left.shift()) await look(c, p, true).catch(() => {});
  }));
}

/** Long ids hold the project, the folder and the path; this is one of them in ten letters. */
const shortId = (id: string): string => (id.startsWith("r-") ? id : `c-${createHash("sha1").update(id).digest("hex").slice(0, 8)}`);

function rowsOf(c: CommandContext, project: Project): Omit<NeedRow, "short">[] {
  const base = { projectId: project.id, project: project.name };
  const data = c.state.review(project.id).value;
  const rows: Omit<NeedRow, "short">[] = listReviews(c, [project], false)
    .filter((r) => !r.cleared)
    .map((r) => ({ ...base, id: r.id, kind: "review", reason: r.message || "Asks for your review", at: r.at, review: r.id, files: r.files.map(({ path, file }) => ({ path, file })), count: r.files.length }));
  const read = c.state.shelf(project.id).value[READ_KEY];
  const unread = (file: FileAddress, at: number): boolean => {
    const id = fileId(file);
    const mtimeMs = data.seen[id]?.mtimeMs ?? 0;
    return (data.cleared[id] ?? 0) < at && (!isReadState(read) || read.read[id] === undefined || mtimeMs > read.read[id]);
  };
  const many = new Map<number, Omit<NeedRow, "short">>();
  for (const f of changedFiles(c, project)) {
    // A deleted file can't be opened or read; it is in Changes.
    if (f.kind === "removed" || !unread(f.file, Date.parse(f.at))) continue;
    const file = { path: f.path, file: f.file };
    if (f.together === null) {
      rows.push({ ...base, id: `${f.kind}:${project.id}:${fileId(f.file)}`, kind: f.kind, reason: f.kind === "added" ? "New file" : "Changed since you last read it", at: f.at, review: null, files: [file], count: 1 });
      continue;
    }
    let row = many.get(f.together);
    if (!row) many.set(f.together, (row = { ...base, id: `together:${project.id}:${f.together}`, kind: "together", reason: "", at: f.at, review: null, files: [], count: 0 }));
    row.count++;
    row.reason = `${row.count} ${row.count === 1 ? "file" : "files"} changed together`;
    if (row.files.length < SHOWN) row.files.push(file);
  }
  return [...rows, ...many.values()];
}

/** Newest first. */
export const needsRows = (c: CommandContext): NeedRow[] => c.state.projects.flatMap((p) => rowsOf(c, p)).map((r) => ({ ...r, short: shortId(r.id) })).sort((a, b) => b.at.localeCompare(a.at));

/** Takes rows out of the list: by id, by path, or all. Nothing is accepted or answered. */
export function clearNeeds(c: CommandContext, key: string | null): { cleared: number } {
  const rows = needsRows(c).filter((r) => key === null || r.id === key || r.short === key || (r.kind !== "together" && r.files.some((f) => f.path === key)));
  if (key !== null && !rows.length) throw new UserError("not_found", `Nothing in the list is ${key}. See: filemark needs list`);
  for (const row of rows) {
    const project = c.state.project(row.projectId)!;
    const file = c.state.review(project.id);
    if (row.review) file.value.requests.find((r) => r.id === row.review)!.cleared = true;
    else {
      const all = row.kind === "together" ? changedFiles(c, project).filter((f) => `together:${project.id}:${f.together}` === row.id) : row.files;
      for (const f of all) file.value.cleared[fileId(f.file)] = Date.now();
    }
    file.save();
    changed(project.id);
  }
  return { cleared: rows.length };
}

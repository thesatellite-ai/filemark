import { stat } from "node:fs/promises";
import { join } from "node:path";
import { fileId, type FileAddress, type FileChange, type Project } from "../shared/contract";
import { CLOSE_DELETED_AFTER_MS } from "../shared/deletedTabs";
import type { CommandContext } from "./commands/handlers";
import { unsavedList } from "./edit/actions";
import { log } from "./log";
import { dropDeleted } from "./tabGroups";

/**
 * Files deleted on disk leave the tab groups that are not shown. The window
 * closes the shown group's tabs itself (renderer deletedTabs.ts); this is the
 * same rule for the groups only the session file holds. A file that is back
 * after the wait, one with unsaved text, and every file of a folder that can't
 * be reached (a disk unplugged, a project folder moved) keep their tabs.
 */
export function closeDeletedTabs(c: CommandContext): () => void {
  const timers = new Set<NodeJS.Timeout>();
  const listen = (projectId: string, changes: FileChange[]): void => {
    const removed = changes.filter((ch) => ch.type === "removed").map(({ folderId, relPath }) => ({ folderId, relPath }));
    if (removed.length === 0) return;
    const timer = setTimeout(() => {
      timers.delete(timer);
      const project = c.state.project(projectId);
      if (project) stillGone(c, project, removed).then((gone) => drop(c, project, gone)).catch((err: unknown) => log("error", "Closing tabs of deleted files failed", err));
    }, CLOSE_DELETED_AFTER_MS);
    timers.add(timer);
  };
  c.windows.fileListeners.add(listen);
  return () => {
    for (const t of timers) clearTimeout(t);
    c.windows.fileListeners.delete(listen);
  };
}

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

/** The files that are still not on disk, in a folder that is, without unsaved text. */
export async function stillGone(c: CommandContext, project: Project, files: readonly FileAddress[]): Promise<FileAddress[]> {
  if (!c.state.settings.stored.settings.sidebar.closeDeletedTabs) return [];
  const unsaved = new Set(unsavedList(c, project).map((u) => fileId(u.file)));
  const out: FileAddress[] = [];
  for (const file of files) {
    const folder = project.folders.find((f) => f.id === file.folderId);
    if (!folder || unsaved.has(fileId(file))) continue;
    if (!(await exists(folder.path)) || (await exists(join(folder.path, file.relPath)))) continue;
    out.push(file);
  }
  return out;
}

function drop(c: CommandContext, project: Project, files: FileAddress[]): void {
  if (files.length === 0) return;
  const session = c.state.session(project.id);
  if (!dropDeleted(session.value, files)) return;
  session.save();
  c.windows.forProject(project.id)?.send({ type: "groups-changed", session: session.value, switched: false });
}

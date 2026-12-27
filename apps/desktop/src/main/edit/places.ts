import { lstatSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Project, ProjectFolder } from "../../shared/contract";
import { holds } from "../../shared/onlyFiles";
import type { EntryKind, EntryPlace, EntryRef } from "../../shared/requests/edit";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { isNoiseDir } from "../fileRules";
import { resolveInFolder } from "../files";
import { settingsPath } from "../settingsFile";
import { isSettingsFile, SETTINGS_FILE_ADDRESS } from "../../shared/settingsAddress";

/** A path inside one folder of one project: the only kind of place Filemark writes to. */
export interface Place {
  project: Project;
  folder: ProjectFolder;
  /** "" for the project folder itself. */
  relPath: string;
  path: string;
  /** settings.jsonc, in Filemark's data folder: read, saved and kept unsaved, nothing else. */
  appFile?: true;
}

/** The longest name macOS takes for one file or folder, in bytes. */
const MAX_NAME_BYTES = 255;
/** As many linked folders as the sidebar follows, so a write never goes where the tree does not show. */
const MAX_LINK_HOPS = 3;

/**
 * Where an entry is, checked to be inside a project folder. A window's address
 * is always in its own project; a path from the command line in the project
 * with the deepest folder that holds it, or in `within` when given.
 */
export function placeOf(c: CommandContext, ref: EntryRef, within: Project | null): Place {
  if ("path" in ref) return placeOfPath(c, ref.path, within);
  if (!within) throw new UserError("invalid", "A file address needs its project.");
  if (isSettingsFile(ref)) {
    const home: ProjectFolder = { id: SETTINGS_FILE_ADDRESS.folderId, path: c.state.home, label: "Filemark", source: { kind: "local" } };
    return check({ project: within, folder: home, relPath: SETTINGS_FILE_ADDRESS.relPath, path: settingsPath(c.state.home), appFile: true });
  }
  const folder = within.folders.find((f) => f.id === ref.folderId);
  if (!folder) throw new UserError("not_found", "That folder is not in this project any more.");
  if (ref.relPath === "") return check({ project: within, folder, relPath: "", path: folder.path });
  if (!holds(folder, ref.relPath)) throw new UserError("not_found", `${ref.relPath} is not in this project: it has only some files of ${folder.path}.`);
  const path = resolveInFolder(folder, ref.relPath);
  if (!path) throw new UserError("invalid", `Not a path inside the folder: ${ref.relPath}`);
  return check({ project: within, folder, relPath: ref.relPath, path });
}

export function placeOfPath(c: CommandContext, typed: string, within: Project | null): Place {
  if (!isAbsolute(typed)) throw new UserError("invalid", `Not a full path: ${typed}`);
  const path = resolve(typed);
  // Only the path as typed: a real location reached through a link would be a way around the check.
  let best: { project: Project; folder: ProjectFolder; rel: string } | null = null;
  for (const project of within ? [within] : c.state.projects) {
    for (const folder of project.folders) {
      const rel = relative(folder.path, path);
      if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) continue;
      // Of a folder with only some files in the project: those, and the folder as a place for a new one.
      if (rel !== "" && !holds(folder, rel)) continue;
      const deeper = folder.path.length - (best?.folder.path.length ?? -1);
      if (deeper > 0 || (deeper === 0 && best?.folder.only && !folder.only)) best = { project, folder, rel };
    }
  }
  if (!best) throw new UserError("not_found", `${path} is in no project, and Filemark changes files only inside project folders.`);
  return check({ project: best.project, folder: best.folder, relPath: best.rel.split(sep).join("/"), path });
}

/**
 * The one path check. Every folder on the way that is a link must be one the
 * sidebar follows (not in a skipped folder, not too many links deep): then it
 * is the user's own link, shown as part of the folder. Anything else that
 * leads outside is refused.
 */
function check(place: Place): Place {
  if (!statSync(place.folder.path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new UserError("not_found", `The folder ${place.folder.path} is not there right now.`);
  }
  const parts = place.relPath ? place.relPath.split("/") : [];
  let at = place.folder.path;
  let hops = 0;
  for (const [i, part] of parts.entries()) {
    at = join(at, part);
    const s = lstatSync(at, { throwIfNoEntry: false });
    if (!s) break;
    const last = i === parts.length - 1;
    if (!last && isNoiseDir(part)) throw new UserError("invalid", `Filemark does not change files inside ${part}.`);
    if (s.isSymbolicLink() && !last) {
      hops += 1;
      if (isNoiseDir(part) || hops > MAX_LINK_HOPS) throw new UserError("invalid", `${place.relPath} goes through a link the sidebar does not follow.`);
    }
  }
  return place;
}

/** For answers and events: the address, the path and what it is now. */
export function entryOf(place: Place): EntryPlace {
  const s = lstatSync(place.path, { throwIfNoEntry: false });
  const kind: EntryKind = s?.isDirectory() || (s?.isSymbolicLink() && statSync(place.path, { throwIfNoEntry: false })?.isDirectory()) ? "folder" : "file";
  return { folderId: place.folder.id, relPath: place.relPath, path: place.path, kind };
}

/** The same folder, another relative path. */
export function child(place: Place, relPath: string): Place {
  if (place.appFile) throw appFileOnly();
  return check({ ...place, relPath, path: relPath ? join(place.folder.path, ...relPath.split("/")) : place.folder.path });
}

const appFileOnly = (): UserError => new UserError("invalid", "settings.jsonc can only be read, edited and saved here; it stays in Filemark's data folder.");

/** A name for one file or folder: no "/", not empty, not "." or "..", short enough for the disk. */
export function checkName(name: string): string {
  if (name.trim() === "") throw new UserError("invalid", "The name is empty.");
  if (name === "." || name === "..") throw new UserError("invalid", `"${name}" can't be a name.`);
  if (name.includes("/") || name.includes("\0")) throw new UserError("invalid", `A name can't hold "/": ${name}`);
  if (Buffer.byteLength(name, "utf8") > MAX_NAME_BYTES) throw new UserError("invalid", `The name is too long (at most ${MAX_NAME_BYTES} bytes).`);
  return name;
}

/** An existing entry that is no project's folder, open or closed. */
export function requireEntry(c: CommandContext, place: Place): void {
  if (place.appFile) throw appFileOnly();
  if (place.relPath === "" || c.state.projects.some((p) => p.folders.some((f) => resolve(f.path) === place.path))) throw new UserError("invalid", "A project folder itself can't be renamed, moved or deleted here. Change the project with: filemark folder remove");
  if (!lstatSync(place.path, { throwIfNoEntry: false })) throw new UserError("not_found", `Nothing is at ${place.path}`);
}

/** For Finder, Terminal, Open With and Share: any existing entry, the project folder included. */
export function checkedPath(c: CommandContext, ref: EntryRef, within: Project | null): string {
  const place = placeOf(c, ref, within);
  if (!lstatSync(place.path, { throwIfNoEntry: false })) throw new UserError("not_found", `Nothing is at ${place.path}`);
  return place.path;
}

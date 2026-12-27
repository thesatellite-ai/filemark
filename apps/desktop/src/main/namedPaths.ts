import { statSync } from "node:fs";
import { join, sep } from "node:path";
import type { CliRequest, Project, ProjectFolder } from "../shared/contract";
import { cleanPath, fileTries, parseLink } from "../shared/linkRules";
import type { CommandContext } from "./commands/handlers";
import { sidebarNames } from "./commands/core";
import { UserError } from "./errors";
import { foldersContaining, matchProject, realPath } from "./match";

/**
 * "guides/setup.md" for a file of the project folder called guides in the
 * sidebar, from wherever the command runs. Folders from GitHub are kept deep in
 * Filemark's own data folder, so nobody types their path. A file that is there
 * under the path as typed always wins.
 */

/** Requests whose path is no file of a project, or names something to be made. */
const AS_TYPED = new Set<CliRequest["cmd"]>(["project.add", "folder.add", "folder.remove", "folder.rename", "folder.expand", "file.new", "file.mkdir", "ui.screenshot"]);
/** These write to the disk, so they never guess: they say the path to give. */
const EXACT = new Set<CliRequest["cmd"]>(["file.rename", "file.move", "file.copy", "file.duplicate", "file.delete", "file.write", "file.revert", "changes.decide"]);
const FIELDS = ["path", "paths", "file", "with"];

interface Named {
  project: Project;
  folder: ProjectFolder;
  path: string;
}

/** The request with every such name replaced by its path. `typedIn`: the folder the command ran in. */
export function withNamedPaths(c: CommandContext, request: CliRequest, typedIn: string): CliRequest {
  if (AS_TYPED.has(request.cmd) || (request.cmd === "file.write" && request.create)) return request;
  const fields = request as unknown as Record<string, unknown>;
  const next: Record<string, unknown> = {};
  for (const name of FIELDS) {
    const value = fields[name];
    if (typeof value === "string") next[name] = resolved(c, request, value, typedIn);
    else if (Array.isArray(value)) next[name] = value.map((v: unknown) => (typeof v === "string" ? resolved(c, request, v, typedIn) : v));
  }
  return { ...request, ...next } as CliRequest;
}

const there = (path: string): boolean => statSync(path, { throwIfNoEntry: false }) !== undefined;

/** `open` also takes "a.md#Setup", "a%20b.md" and "guide" for guide.md, as a link does. */
function exists(path: string, asLink: boolean): boolean {
  if (there(path)) return true;
  if (!asLink) return false;
  const link = parseLink(path);
  return link.kind === "path" && fileTries(cleanPath(link.path)).some(there);
}

function resolved(c: CommandContext, request: CliRequest, path: string, typedIn: string): string {
  const root = typedIn.endsWith(sep) ? typedIn : typedIn + sep;
  const asLink = request.cmd === "file.open";
  if (!path.startsWith(root) || exists(path, asLink)) return path;
  const typed = path.slice(root.length);
  const found = placesOf(c, request, typed, typedIn, asLink);
  if (!found.length) return path;
  const lines = found.map((f) => `  ${f.path}  (${f.project.name})`).join("\n");
  if (found.length > 1) throw new UserError("ambiguous", `Nothing is at ${path}, and "${typed}" can be more than one file. Give its full path:\n${lines}`);
  if (EXACT.has(request.cmd)) throw new UserError("not_found", `Nothing is at ${path}. A command that changes files takes no folder name of the sidebar. To change this one, give its full path:\n${lines}`);
  return found[0]!.path;
}

function placesOf(c: CommandContext, request: CliRequest, typed: string, typedIn: string, asLink: boolean): Named[] {
  const key = "project" in request && typeof request.project === "string" ? request.project : null;
  const named = key === null ? null : matchProject(c.state.projects, key);
  const projects = named?.kind === "one" ? [named.project] : c.state.projects;
  const wanted = typed.toLowerCase();
  const found = new Map<string, Named>();
  for (const project of projects) {
    const names = sidebarNames(c, project);
    for (const folder of project.folders) {
      for (const name of new Set([names[folder.id]!, folder.label].map((n) => n.toLowerCase()))) {
        const whole = request.cmd === "check.run" && wanted === name;
        if (!name || !(whole || wanted.startsWith(`${name}/`))) continue;
        const path = whole ? folder.path : join(folder.path, typed.slice(name.length + 1));
        // The same place in two projects is one answer: `locate` picks the project.
        if (exists(path, asLink) && !found.has(realPath(path))) found.set(realPath(path), { project, folder, path });
      }
    }
  }
  const all = [...found.values()];
  // The project the command runs in comes first.
  const here = new Set(foldersContaining(c.state.projects, typedIn).map((m) => m.project.id));
  const mine = all.filter((f) => here.has(f.project.id));
  return mine.length === 1 ? mine : all;
}

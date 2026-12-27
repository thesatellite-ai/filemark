import type { FileAddress, Project } from "../../shared/contract";
import { folderOfCopyRoot } from "../../shared/copyRoot";
import { isPicture } from "../../shared/pictures";
import type { GithubCall, GithubCallAnswer } from "../../shared/requests/github";
import type { Commands } from "../commands";
import { fromGithub } from "../commands/github";
import { UserError } from "../errors";
import { resolveInFolder } from "../files";

type Calls = { [K in GithubCall["cmd"]]: (call: Extract<GithubCall, { cmd: K }>) => GithubCallAnswer[K] | Promise<GithubCallAnswer[K]> };

/** What a window asks about GitHub. `project` is null in the start window, which can only read a link. */
export async function githubCall<C extends GithubCall>(c: Commands, project: Project | null, call: C): Promise<GithubCallAnswer[C["cmd"]]> {
  const own = (): Project => {
    if (!project) throw new UserError("invalid", "This window has no project.");
    return project;
  };
  const calls: Calls = {
    state: () => (project ? c.github.state(project) : { folders: [], jobs: [] }),
    read: ({ link }) => c.github.read(String(link)),
    add: ({ link, account }) => (c.github.start(own(), String(link), account), null),
    retry: ({ job }) => (c.github.retry(own(), job), null),
    cancel: ({ job }) => (c.github.cancel(own(), job), null),
    update: ({ folderId }) => c.github.update(own(), fromGithub(own()).filter((f) => folderId === undefined || f.id === folderId)),
    accounts: () => c.github.accountList(),
  };
  if (!Object.hasOwn(calls, call.cmd)) throw new UserError("invalid", "Not a call about GitHub.");
  return (await (calls[call.cmd] as (call: C) => unknown)(call)) as GithubCallAnswer[C["cmd"]];
}

/** A picture anywhere in the copy a folder of the project is in; null when the address is not one. */
export function pictureOfCopy(c: Commands, project: Project, file: FileAddress): string | null {
  const id = typeof file?.folderId === "string" ? folderOfCopyRoot(file.folderId) : null;
  if (id === null) return null;
  const folder = project.folders.find((f) => f.id === id);
  const root = folder && c.github.rootOf(folder);
  const ok = root && typeof file.relPath === "string" && isPicture(file.relPath) && !file.relPath.toLowerCase().split("/").includes(".git");
  const inside = ok ? resolveInFolder({ ...folder, path: root }, file.relPath) : null;
  if (!inside) throw new UserError("invalid", "This picture is not in the project.");
  return inside;
}

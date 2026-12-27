import type { GithubRequest } from "../../shared/requests/github";
import type { Project, ProjectFolder } from "../../shared/contract";
import { UserError } from "../errors";
import { folderOf } from "./core";
import type { CommandContext, Handlers } from "./handlers";

export const githubHandlers: Handlers<GithubRequest> = {
  "github.list": (r, c) => c.github.withChanged(projectsOf(c, r.project).flatMap((p) => c.github.folders(p))),
  async "github.update"(r, c, signal) {
    const done = [];
    for (const project of projectsOf(c, r.project)) {
      const folders = r.folder === undefined ? fromGithub(project) : [asGithub(project, folderOf(c, project, r.folder))];
      done.push(...(await c.github.update(project, folders, signal)));
    }
    return c.github.withChanged(done);
  },
  "github.jobs": (r, c) => c.github.jobList(projectsOf(c, r.project)),
  "github.job"(r, c) {
    const known = c.github.jobList(c.state.projects);
    // Its number in the list, or its id.
    const job = known.find((j) => j.id === r.job) ?? (/^\d+$/.test(r.job) ? known[Number(r.job) - 1] : undefined);
    if (!job) throw new UserError("not_found", `Nothing is being added as "${r.job}". See what is: filemark github jobs`);
    if (r.action === "retry" && job.error === null) throw new UserError("invalid", `${job.title} has not failed; it is still being added.`);
    c.github[r.action](c.state.projects.find((p) => p.name === job.project && c.github.jobList([p]).some((j) => j.id === job.id))!, job.id);
    return { jobs: c.github.jobList(c.state.projects) };
  },
  "github.accounts": (_r, c, signal) => c.github.accountList(signal),
  async "github.use"(r, c, signal) {
    await c.github.use(r.owner, r.account);
    return c.github.accountList(signal);
  },
  async "github.forget"(r, c, signal) {
    const forgot = await c.github.forget(r.owner);
    return { ...(await c.github.accountList(signal)), forgot };
  },
};

export const fromGithub = (project: Project): ProjectFolder[] => project.folders.filter((f) => f.source.kind === "github");

const projectsOf = (c: CommandContext, key: string | undefined): Project[] => (key === undefined ? c.state.projects : [c.find(key)]);

function asGithub(project: Project, folder: ProjectFolder): ProjectFolder {
  if (folder.source.kind !== "github") throw new UserError("invalid", `${folder.path} in ${project.name} is a folder of this Mac, not one from GitHub.`);
  return folder;
}

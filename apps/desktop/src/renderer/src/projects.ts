import type { Project, ProjectListing } from "../../shared/contract";
import { NO_FOLDERS } from "../../shared/noFolders";
import { attempt, bridge } from "./bridge";
import type { Choice, ListPage, Page } from "./palette";
import { useWindow } from "./windowState";

/** Last used first. */
export async function recentProjects(): Promise<ProjectListing[]> {
  const list = (await attempt(bridge.listProjects())) ?? [];
  return [...list].sort((a, b) => (b.lastOpenedAt ?? b.addedAt) - (a.lastOpenedAt ?? a.addedAt));
}

export const folderPaths = (project: Project): string =>
  project.folders.map((f) => f.path).join("  ·  ") || NO_FOLDERS;

/** Asks first. */
export async function removeProject(project: Project): Promise<void> {
  const copies = project.folders.some((f) => f.source.kind === "github");
  const onDisk = copies
    ? "Your own folders are not touched. Folders from GitHub are deleted from this Mac, unless you changed something in them or another project uses them."
    : "The folders and files on disk are not touched.";
  const sure = confirm(`Remove "${project.name}" from Filemark?\n\nIts tabs, stars and saved revisions are forgotten. ${onDisk}`);
  if (!sure) return;
  const kept = await attempt(bridge.removeProject(project.id));
  if (kept) useWindow.getState().notify(kept);
}

export async function renameProject(project: Project, name: string): Promise<void> {
  const next = name.trim();
  if (next && next !== project.name) await attempt(bridge.renameProject(project.id, next));
}

export const renameProjectPage = (project: Project): Page => ({
  prompt: `New name for "${project.name}"`,
  value: project.name,
  submit: (name) => void renameProject(project, name),
});

/** A list of all projects. `pick` says what choosing one does. */
export function projectsPage(
  placeholder: string,
  pick: (project: ProjectListing) => Pick<Choice, "run" | "page" | "preselect">,
  more: () => Choice[] = () => [],
): ListPage {
  return {
    placeholder,
    empty: "No project with that name.",
    async load() {
      const current = useWindow.getState().project?.id;
      const projects = await recentProjects();
      const next = projects.find((p) => p.id !== current);
      return [
        ...projects.map((p) => ({
          id: p.id,
          title: p.name,
          detail: folderPaths(p),
          mark: p.id === current ? "this window" : p.open ? "open" : undefined,
          preselect: p === next,
          ...pick(p),
        })),
        ...more(),
      ];
    },
  };
}

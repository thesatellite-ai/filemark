import { create } from "zustand";
import { useSettings } from "@/app/settings";
import type { LibraryFile } from "@/app/store";
import type { FileAddress, GithubSource, ProjectFolder } from "../../../shared/contract";
import { copyRootId } from "../../../shared/copyRoot";
import { readNames } from "../../../shared/githubLink";
import { cleanPath } from "../../../shared/linkRules";
import type { GithubState } from "../../../shared/requests/github";
import { attempt, bridge } from "../bridge";
import { useWindow } from "../windowState";

/** What main last said about this project's folders from GitHub, and the links being added. */
export const useGithub = create<GithubState>(() => ({ folders: [], jobs: [] }));

export async function loadGithub(): Promise<void> {
  const state = await attempt(bridge.github({ cmd: "state" }));
  if (state) useGithub.setState(state);
}

type GithubFolder = ProjectFolder & { source: GithubSource };

export const githubFolders = (): GithubFolder[] =>
  (useWindow.getState().project?.folders ?? []).filter((f): f is GithubFolder => f.source?.kind === "github");

export const githubFolder = (folderId: string): GithubFolder | undefined => githubFolders().find((f) => f.id === folderId);

/** The other hosts the settings allow. */
export const githubHosts = (): string[] => readNames(useSettings.getState().settings.github.hosts);

/** Updates one folder, or all of them, and says how it went. */
export async function updateFromGithub(folderId?: string): Promise<void> {
  const done = await attempt(bridge.github({ cmd: "update", ...(folderId !== undefined && { folderId }) }));
  if (done?.length) useWindow.getState().notify([...new Set(done.map((u) => u.message))].join(" "));
}

/** Where a picture of a document can be in the rest of its repository, for a
 *  folder that shows only a part of it. */
export function picturesOfCopy(file: LibraryFile, path: string): FileAddress[] {
  const folder = file.folderId ? githubFolder(file.folderId) : undefined;
  if (!folder || path.startsWith("~")) return [];
  // "/logo.png" starts at the top of the repository, as on GitHub.
  const from = path.startsWith("/") ? path : `/${folder.source.dir}/${file.path}/../${path}`;
  return [{ folderId: copyRootId(folder.id), relPath: cleanPath(from).slice(1) }];
}

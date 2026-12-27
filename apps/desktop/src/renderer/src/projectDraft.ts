import { create } from "zustand";
import type { Project } from "../../shared/contract";
import { readGithubLink } from "../../shared/githubLink";
import { bridge } from "./bridge";
import { githubHosts } from "./github/state";

interface Draft {
  folders: { path: string; name: string }[];
  /** Links to GitHub, fetched once the project is there. */
  links: { link: string; title: string; repo: string }[];
  /** Null = not typed yet, so it follows the first folder. */
  name: string | null;
  /** The project that already has these folders. */
  existing: Project | null;
  problem: string | null;
}

const EMPTY: Draft = { folders: [], links: [], name: null, existing: null, problem: null };

/** The new project being put together. */
export const useDraft = create<Draft>(() => EMPTY);

export const clearDraft = (): void => useDraft.setState(EMPTY);

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

async function setFolders(paths: string[]): Promise<void> {
  try {
    const unique = [...new Set(paths)];
    const { folders, existing } = await bridge.checkFolders(unique);
    const problem = folders.length < unique.length ? "Only folders can be added to a project." : null;
    useDraft.setState({ folders, existing, problem });
  } catch (err) {
    useDraft.setState({ problem: messageOf(err) });
  }
}

const paths = (): string[] => useDraft.getState().folders.map((f) => f.path);

export const addToDraft = (added: string[]): Promise<void> => setFolders([...paths(), ...added]);

/** False when it is not a link that can be added; `problem` then says why. */
export function addLinkToDraft(text: string): boolean {
  const link = text.trim();
  const read = readGithubLink(link, githubHosts());
  if (!read.ok) {
    useDraft.setState({ problem: read.problem });
    return false;
  }
  const { owner, repo, rest } = read.link;
  const entry = { link, title: [`${owner}/${repo}`, ...rest].join("/"), repo };
  useDraft.setState((s) => ({ problem: null, links: [...s.links.filter((l) => l.link !== link), entry] }));
  return true;
}

export const removeLinkFromDraft = (link: string): void => useDraft.setState((s) => ({ links: s.links.filter((l) => l.link !== link) }));

export const removeFromDraft = (path: string): Promise<void> => setFolders(paths().filter((p) => p !== path));

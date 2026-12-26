import { create } from "zustand";
import type { Project } from "../../shared/contract";
import { bridge } from "./bridge";

interface Draft {
  folders: { path: string; name: string }[];
  /** Null = not typed yet, so it follows the first folder. */
  name: string | null;
  /** The project that already has these folders. */
  existing: Project | null;
  problem: string | null;
}

const EMPTY: Draft = { folders: [], name: null, existing: null, problem: null };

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

export const removeFromDraft = (path: string): Promise<void> => setFolders(paths().filter((p) => p !== path));

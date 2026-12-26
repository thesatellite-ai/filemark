import { create } from "zustand";

/**
 * The text each viewer draws now, keyed by viewer. Side by side draws two, of
 * different files or the same one. A file no viewer draws is not kept.
 */
export const useShownSources = create<{ byViewer: Record<string, { fileId: string; text: string }> }>(() => ({ byViewer: {} }));

/** A viewer draws this text now; null: it draws nothing (or is gone). */
export function showSource(viewer: string, shown: { fileId: string; text: string } | null): void {
  useShownSources.setState(({ byViewer }) => {
    const { [viewer]: _old, ...rest } = byViewer;
    return { byViewer: shown ? { ...rest, [viewer]: shown } : rest };
  });
}

/** The text drawn for a file, when a viewer draws it. */
export const sourceOf = (fileId: string): string | undefined =>
  Object.values(useShownSources.getState().byViewer).find((s) => s.fileId === fileId)?.text;

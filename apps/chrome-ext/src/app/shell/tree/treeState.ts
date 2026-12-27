import { create } from "zustand";
import type { Naming, TreePlace, TreeTarget } from "../../host/treeFiles";

/** Where a right-click menu is open, and for what. */
export interface MenuAt {
  x: number;
  y: number;
  on: TreeTarget[];
  at: TreePlace;
  /** Gets the focus back when the menu closes. */
  back: HTMLElement | null;
}

interface TreeState {
  /** Selected rows by tree key (a file id, or "folderId/path" for a folder). */
  selected: ReadonlySet<string>;
  /** Where a ⇧-click range starts. */
  anchor: string | null;
  /** A name being typed in the tree, with the text so far: kept here so it
   *  survives the tree drawing itself again after a change on disk. */
  naming: (Naming & { draft: string; error: string | null }) | null;
  menu: MenuAt | null;
  /** The folder rows are being dragged over, by tree key. */
  dropOn: string | null;
}

export const useTree = create<TreeState>(() => ({
  selected: new Set(),
  anchor: null,
  naming: null,
  menu: null,
  dropOn: null,
}));

/** The tree key of a folder: unique in the sidebar. */
export const folderKey = (folderId: string, path: string): string => `${folderId}/${path}`;

/** Asks for a name in the tree: a new file or folder in `at`, or a new name. */
export function startNaming(naming: Naming): void {
  const draft = naming.kind === "rename" ? naming.target.path.split("/").pop()! : "";
  useTree.setState({ naming: { ...naming, draft, error: null }, menu: null });
}

export const stopNaming = (): void => useTree.setState({ naming: null });

export function openMenu(menu: MenuAt): void {
  useTree.setState({ menu });
}

export function closeMenu(): void {
  const { menu } = useTree.getState();
  useTree.setState({ menu: null });
  menu?.back?.focus({ preventScroll: true });
}

/** A click on a row: alone, added (⌘) or as a range from the anchor (⇧). */
export function selectRow(key: string, how: "only" | "toggle" | "range", order: () => string[]): void {
  const { selected, anchor } = useTree.getState();
  if (how === "only") return useTree.setState({ selected: new Set([key]), anchor: key });
  if (how === "toggle") {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    return useTree.setState({ selected: next, anchor: key });
  }
  const keys = order();
  const from = keys.indexOf(anchor ?? key);
  const to = keys.indexOf(key);
  if (from === -1 || to === -1) return useTree.setState({ selected: new Set([key]), anchor: key });
  const [low, high] = from < to ? [from, to] : [to, from];
  useTree.setState({ selected: new Set(keys.slice(low, high + 1)) });
}

/** The data type of rows dragged inside the tree: their keys, as JSON. */
export const TREE_DRAG = "application/x-filemark-tree";

/** Drag events a folder in the tree took: the page-wide drop area leaves them
 *  alone (no "add to library" cover, no adding). */
export const takenDrops = new WeakSet<Event>();

/** A key as the host reads it: "Ctrl+Mod+Alt+Shift+KeyC", in that order. */
export function chordOf(e: { ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; code: string }): string {
  return `${e.ctrlKey ? "Ctrl+" : ""}${e.metaKey ? "Mod+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${e.code}`;
}

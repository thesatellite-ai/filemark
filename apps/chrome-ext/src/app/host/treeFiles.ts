/**
 * File actions in the sidebar's folder trees, for a host that can change
 * files (the desktop app). The shell draws the menus, the name fields, the
 * selection and the dragging; the host says what each action does. Without
 * it the tree reads only, as in the extension.
 */

/** A row of a folder tree: a file, a folder inside a project folder, or the
 *  project folder itself (`kind` "folder", `path` ""). */
export interface TreeTarget {
  kind: "file" | "folder";
  folderId: string;
  /** Inside the project folder, "/" separated. */
  path: string;
}

/** A folder new files go into, or things are pasted or dropped into. */
export interface TreePlace {
  folderId: string;
  /** "" for the project folder itself. */
  dir: string;
}

/** One line of a right-click menu. */
export interface TreeMenuItem {
  id: string;
  label: string;
  /** The key, as shown: "⌘C". */
  keys?: string;
  /** Shown, but can't be chosen now. */
  disabled?: boolean;
  run(): void;
  /** Opens a list of choices in its place, such as the apps for Open With. */
  submenu?: () => Promise<TreeMenuItem[]>;
}

/** Where a menu was opened: the tree, a tab or the breadcrumbs. */
export type TreeMenuPlace = "tree" | "tab" | "crumb";

/** What a name typed in the tree is for. */
export type Naming =
  | { kind: "file" | "folder"; at: TreePlace }
  | { kind: "rename"; target: TreeTarget };

export interface TreeFiles {
  /**
   * The right-click menu, as groups of items with a line between them.
   * `on`: the rows it acts on, the clicked one first; empty for the empty
   * part of a folder, then `at` is that folder.
   */
  menu(on: TreeTarget[], at: TreePlace, where: TreeMenuPlace): TreeMenuItem[][];
  /**
   * A key pressed while the tree has the focus, as "Mod+KeyC" (Mod is ⌘).
   * True when the host acted on it; then the page does not get it.
   */
  key(code: string, on: TreeTarget[], at: TreePlace): boolean;
  /** Why the typed name can't be used, or null. Called while typing. */
  checkName(naming: Naming, name: string): Promise<string | null>;
  /** Makes the file or folder, or renames. False when it did not happen (it said why). */
  commitName(naming: Naming, name: string): Promise<boolean>;
  /** Moves, or with `copy` copies, the rows into a folder. */
  move(on: TreeTarget[], to: TreePlace, copy: boolean): Promise<void>;
  /** Files and folders dragged in from outside, copied into a folder. */
  dropIn(files: File[], to: TreePlace): Promise<void>;
  /** Rows cut and not yet pasted, by tree key: they look faded. */
  useCut(): ReadonlySet<string>;
  /** Every file shows, not only documents. */
  useShowAll(): boolean;
  setShowAll(on: boolean): void;
  /** Folders with nothing shown in them, per project folder: they still show. */
  useEmptyDirs(): Readonly<Record<string, readonly string[]>>;
}

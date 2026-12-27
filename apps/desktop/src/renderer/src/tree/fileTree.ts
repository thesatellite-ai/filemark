import { useEffect, useMemo } from "react";
import { create } from "zustand";
import type { Naming, TreeFiles, TreeMenuItem, TreeMenuPlace, TreePlace, TreeTarget } from "@/app/host/treeFiles";
import { useSettings } from "@/app/settings";
import { setAllOpen } from "@/app/shell/Sidebar";
import { folderKey, startNaming, useTree } from "@/app/shell/tree/treeState";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress } from "../../../shared/contract";
import { prettyKey, usLabel } from "../../../shared/features/keys";
import type { EditCall, EditResult, EntryRef } from "../../../shared/requests/edit";
import { attempt, bridge } from "../bridge";
import { commandById, runCommand } from "../commands";
import { compareWithSelected, editFile, selectForCompare } from "../editor/commands";
import { openFolderSearch } from "../find/panel";
import { keyLabel } from "../keys";
import { emptyFoldersNow } from "../library";
import { askToUpdateLinks } from "../linkUpdate";
import { setSidebar, sidebarShown } from "../sidebar";
import { openBeside } from "../split";
import { openFile } from "../tabActions";
import { markRead, useUnread } from "../unread";
import { useWindow } from "../windowState";
import { foldName } from "../../../shared/sameText";

/** What the tree's file actions keep between clicks. */
interface FileTreeState {
  /** Rows cut or copied in the tree, waiting for Paste. Never the system clipboard. */
  held: { mode: "cut" | "copy"; on: TreeTarget[] } | null;
  /** Tree keys of the rows cut: drawn faded. */
  cut: ReadonlySet<string>;
  /** The file chosen with Select for Compare. */
  compareWith: TreeTarget | null;
  /** What Undo takes back now ("Undo Rename"), or null. */
  undo: string | null;
  /** What Redo does again now ("Redo Rename"), or null. */
  redo: string | null;
  /** Null until main has said. */
  showAll: boolean | null;
  /** Rows waiting for the answer to "Move to the Trash?", and where the focus goes after. */
  trashAsk: { on: TreeTarget[]; back: HTMLElement | null } | null;
}

export const useFileTree = create<FileTreeState>(() => ({
  held: null,
  cut: new Set(),
  compareWith: null,
  undo: null,
  redo: null,
  showAll: null,
  trashAsk: null,
}));

const NO_CUT: ReadonlySet<string> = new Set();

const refOf = (target: TreeTarget): FileAddress => ({ folderId: target.folderId, relPath: target.path });
const refOfPlace = (place: TreePlace): FileAddress => ({ folderId: place.folderId, relPath: place.dir });
const parentOf = (path: string): string => path.split("/").slice(0, -1).join("/");
const nameOf = (target: TreeTarget): string => {
  if (target.path) return target.path.split("/").pop()!;
  const folder = useLibrary.getState().folders[target.folderId];
  return folder?.label ?? folder?.name ?? "";
};
const join = (dir: string, name: string): string => (dir ? `${dir}/${name}` : name);
/** A project folder itself can't be renamed, moved or deleted. */
const inside = (on: TreeTarget[]): TreeTarget[] => on.filter((t) => t.path !== "");
const filesIn = (on: TreeTarget[]): TreeTarget[] => on.filter((t) => t.kind === "file");
const idOf = (target: TreeTarget): string => fileId(refOf(target));
const treeKeyOf = (target: TreeTarget): string => (target.kind === "folder" ? folderKey(target.folderId, target.path) : idOf(target));
/** The key text shown in the menu, as the Mac writes it, with the letter of the user's keyboard. */
const shown = (code: string): string =>
  prettyKey(code, (key) => {
    const own = keyLabel(key);
    return own === key ? usLabel(key) : own;
  });

/** A change on disk; errors are shown. Undo's label follows it; the tree follows main's files-changed. */
async function change<C extends Extract<EditCall, { cmd: "create" | "rename" | "move" | "copy" | "duplicate" | "trash" | "undo" | "redo" }>>(
  call: C,
): Promise<EditResult | undefined> {
  const result: EditResult | undefined = await attempt(bridge.edit(call));
  if (result) {
    useFileTree.setState({ undo: result.undo, redo: result.redo });
    // A rename or move (an undo of one too) asks before links to it are changed.
    void askToUpdateLinks(result.changes);
  }
  return result;
}

/** Waits until a new file is in the tree, so it can be opened. */
function whenListed(id: string, ms = 3000): Promise<boolean> {
  if (useLibrary.getState().files[id]) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      stop();
      resolve(false);
    }, ms);
    const stop = useLibrary.subscribe((s) => {
      if (!s.files[id]) return;
      stop();
      window.clearTimeout(timer);
      resolve(true);
    });
  });
}

// --- What each action does ---------------------------------------------------

/** A name is typed in the tree, so the tree shows first (from a tab, a breadcrumb or the palette). */
function askName(naming: Naming): void {
  if (!sidebarShown()) setSidebar(true);
  startNaming(naming);
}

function hold(mode: "cut" | "copy", on: TreeTarget[]): void {
  const rows = inside(on);
  if (rows.length === 0) return;
  // The faded rows, by tree key: a file's is its id.
  const cut = new Set<string>();
  if (mode === "cut") for (const t of rows) cut.add(treeKeyOf(t));
  useFileTree.setState({ held: { mode, on: rows }, cut: mode === "cut" ? cut : NO_CUT });
}

async function paste(to: TreePlace): Promise<void> {
  const { held } = useFileTree.getState();
  if (!held) return;
  const entries = held.on.map(refOf);
  if (held.mode === "cut") {
    const done = await change({ cmd: "move", entries, to: refOfPlace(to) });
    if (done) useFileTree.setState({ held: null, cut: NO_CUT });
  } else await change({ cmd: "copy", entries, to: refOfPlace(to), keepBoth: true });
}

/** Asks first unless the setting says not to. */
function trash(on: TreeTarget[]): void {
  const rows = inside(on);
  if (rows.length === 0) return;
  if (useSettings.getState().settings.sidebar.askBeforeTrash) {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    useFileTree.setState({ trashAsk: { on: rows, back } });
  } else void trashNow(rows);
}

export async function trashNow(on: TreeTarget[]): Promise<void> {
  const result = await change({ cmd: "trash", entries: on.map(refOf), recursive: true });
  if (!result) return;
  const gone = new Set(on.map(treeKeyOf));
  useTree.setState((s) => ({ selected: new Set([...s.selected].filter((k) => !gone.has(k))) }));
}

function copyPaths(on: TreeTarget[], relative: boolean): void {
  const { folders } = useLibrary.getState();
  const text = on
    .map((t) => {
      if (relative) return t.path || ".";
      const root = folders[t.folderId]?.rootPath ?? "";
      return t.path ? `${root}/${t.path}` : root;
    })
    .join("\n");
  if (text) void attempt(bridge.copyText(text));
}

async function openAll(on: TreeTarget[], beside: boolean): Promise<void> {
  for (const t of filesIn(on)) {
    if (beside) await openBeside(idOf(t));
    else await openFile(idOf(t), "keep");
  }
}

function toggleStar(on: TreeTarget[]): void {
  const { files, toggleStar } = useLibrary.getState();
  const ids = filesIn(on).map(idOf).filter((id) => files[id]);
  const star = !files[ids[0] ?? ""]?.starred;
  for (const id of ids) if (!!files[id]!.starred !== star) void toggleStar(id);
}

export async function undo(): Promise<void> {
  if (useFileTree.getState().undo) await change({ cmd: "undo" });
  else useWindow.getState().notify("Nothing to undo in the files.");
}

export async function redo(): Promise<void> {
  if (useFileTree.getState().redo) await change({ cmd: "redo" });
  else useWindow.getState().notify("Nothing to redo in the files.");
}

// --- Names typed in the tree ---------------------------------------------------

/** Paths of files, and of folders, in one project folder, as the window knows them. */
function entriesOf(folderId: string): { files: Set<string>; all: Map<string, string> } {
  const files = new Set<string>();
  const all = new Map<string, string>();
  const add = (path: string) => all.set(foldName(path), path);
  for (const f of Object.values(useLibrary.getState().files)) {
    if (f.folderId !== folderId || f.missing) continue;
    files.add(f.path);
    add(f.path);
    for (let at = f.path.indexOf("/"); at !== -1; at = f.path.indexOf("/", at + 1)) add(f.path.slice(0, at));
  }
  for (const dir of emptyFoldersNow()[folderId] ?? []) {
    const parts = dir.split("/");
    for (let i = 1; i <= parts.length; i++) add(parts.slice(0, i).join("/"));
  }
  return { files, all };
}

/** Why a typed name can't be used, or null. The disk has the last word when it is made. */
export function nameProblem(naming: Naming, name: string): string | null {
  const rename = naming.kind === "rename";
  if (name.trim() === "") return "Type a name.";
  if (rename && name.includes("/")) return `A new name can't hold "/". To move it, drag it onto another folder.`;
  const parts = name.split("/");
  if (parts.some((p) => p === "")) return `Each part between "/" needs a name.`;
  if (parts.some((p) => p === "." || p === "..")) return `"." and ".." can't be names.`;
  if (parts.some((p) => p !== p.trim())) return "A name can't start or end with a space.";
  if (parts.some((p) => p.includes(":"))) return `A name can't hold ":" on the Mac.`;
  const folderId = rename ? naming.target.folderId : naming.at.folderId;
  const dir = rename ? parentOf(naming.target.path) : naming.at.dir;
  const self = rename ? naming.target.path : null;
  const { files, all } = entriesOf(folderId);
  for (let i = 1; i < parts.length; i++) {
    const on = parts.slice(0, i).join("/");
    if (files.has(join(dir, on))) return `"${on}" is a file, so nothing can go inside it.`;
  }
  const full = join(dir, name);
  const there = all.get(foldName(full));
  if (!there || there === self) return null;
  if (there === full) return `"${name}" is already here. Choose another name.`;
  return `"${there.split("/").pop()}" is already here, in other capitals. The Mac sees them as the same name.`;
}

async function commitName(naming: Naming, name: string): Promise<boolean> {
  const call: EditCall =
    naming.kind === "rename"
      ? { cmd: "rename", entry: refOf(naming.target), name }
      : { cmd: "create", parent: refOfPlace(naming.at), name, kind: naming.kind };
  let result: EditResult;
  try {
    result = await bridge.edit(call);
  } catch (err) {
    // Shown under the name, which stays open to be changed.
    const now = useTree.getState().naming;
    if (now) useTree.setState({ naming: { ...now, error: err instanceof Error ? err.message : String(err) } });
    return false;
  }
  useFileTree.setState({ undo: result.undo, redo: result.redo });
  void askToUpdateLinks(result.changes);
  const made = result.changes.flatMap((c) => (c.op === "created" || c.op === "moved" ? [c.to] : []));
  const last = made.at(-1);
  if (!last) return true;
  if (last.kind === "file" && naming.kind === "file") {
    const id = fileId(last);
    if (await whenListed(id)) await openFile(id, "keep");
  }
  const key = last.kind === "folder" ? folderKey(last.folderId, last.relPath) : fileId(last);
  useTree.setState({ selected: new Set([key]), anchor: key });
  return true;
}

// --- The menu ---------------------------------------------------------------------

/** An action of the tree: its menu line, and its key while the tree has the focus. */
interface Action {
  id: string;
  label: string | ((on: TreeTarget[]) => string);
  code?: string;
  /** Left out of the menu where it can't apply. */
  shows(on: TreeTarget[], at: TreePlace, where: TreeMenuPlace): boolean;
  /** Shown but off. */
  off?(on: TreeTarget[], at: TreePlace): boolean;
  run(on: TreeTarget[], at: TreePlace): void;
  submenu?(on: TreeTarget[]): () => Promise<TreeMenuItem[]>;
}

const one = (on: TreeTarget[]) => on.length === 1;
const allFiles = (on: TreeTarget[]) => on.length > 0 && on.every((t) => t.kind === "file");
const oneFolderOrNone = (on: TreeTarget[]) => on.length === 0 || (one(on) && on[0]!.kind === "folder");
const anyInside = (on: TreeTarget[]) => on.length > 0 && on.every((t) => t.path !== "");
const has = (id: string) => commandById(id) !== undefined;
const runById = (id: string): void => {
  const command = commandById(id);
  if (command) runCommand(command);
};

/** The groups of the menu, in order, with a line between them. Each item at most once. */
const GROUPS: Action[][] = [
  [
    { id: "new-file", label: "New File…", shows: (on, _at, where) => where !== "tab" && (on.length <= 1), run: (_on, at) => askName({ kind: "file", at }) },
    { id: "new-folder", label: "New Folder…", shows: (on, _at, where) => where !== "tab" && (on.length <= 1), run: (_on, at) => askName({ kind: "folder", at }) },
  ],
  [
    { id: "open", label: "Open", code: "Enter", shows: (on, _at, where) => where === "tree" && allFiles(on), run: (on) => void openAll(on, false) },
    { id: "open-side", label: "Open to the Side", code: "Ctrl+Enter", shows: (on, _at, where) => where !== "tab" && allFiles(on), run: (on) => void openAll(on, true) },
    { id: "edit", label: "Edit", code: "Mod+KeyE", shows: (on) => allFiles(on) && one(on) && has("edit"), run: (on) => void editFile(idOf(on[0]!)) },
    {
      id: "open-with",
      label: "Open With",
      shows: (on) => allFiles(on) && one(on),
      run: () => undefined,
      submenu: (on) => async () => {
        const entry = refOf(on[0]!);
        const apps = (await attempt(bridge.edit({ cmd: "open-with-apps", entry }))) ?? [];
        const items: TreeMenuItem[] = apps.map((app) => ({
          id: `open-with:${app.path}`,
          label: app.isDefault ? `${app.name} (default)` : app.name,
          run: () => void attempt(bridge.edit({ cmd: "open-with", entry, app: app.path })),
        }));
        if (!apps.some((app) => app.isDefault)) items.push({ id: "open-with:default", label: "The default app", run: () => void attempt(bridge.edit({ cmd: "open-with", entry })) });
        return items;
      },
    },
  ],
  [
    { id: "reveal", label: "Reveal in Finder", code: "Alt+Mod+KeyR", shows: () => true, run: (on, at) => void attempt(bridge.edit({ cmd: "reveal", entries: on.length ? on.map(refOf) : [refOfPlace(at)] })) },
    {
      id: "reveal-in-tree",
      label: "Reveal in Explorer View",
      shows: (on, _at, where) => where !== "tree" && allFiles(on) && one(on),
      run: (on) => void useLibrary.getState().setActive(idOf(on[0]!)).then(() => runById("show-in-sidebar")),
    },
    { id: "terminal", label: "Open in Terminal", shows: (on) => on.length <= 1, run: (on, at) => void attempt(bridge.edit({ cmd: "terminal", entry: on[0] ? refOf(on[0]) : refOfPlace(at) })) },
    { id: "share", label: "Share…", shows: (on) => allFiles(on), run: (on) => void attempt(bridge.edit({ cmd: "share", entries: on.map(refOf) })) },
  ],
  [
    {
      id: "search-folder",
      label: "Search in this folder",
      code: "Alt+Shift+KeyF",
      shows: (on) => oneFolderOrNone(on),
      run: (on, at) => openFolderSearch(at.folderId, on[0]?.path ?? at.dir),
    },
  ],
  [
    { id: "compare-select", label: "Select for Compare", shows: (on) => allFiles(on) && one(on), run: (on) => selectForCompare(on[0]!) },
    {
      id: "compare-with-selected",
      label: (on) => {
        const other = useFileTree.getState().compareWith;
        return other && !(on[0] && idOf(other) === idOf(on[0])) ? `Compare with "${nameOf(other)}"` : "Compare with Selected";
      },
      shows: (on) => allFiles(on) && one(on) && has("compare-with-selected"),
      off: (on) => {
        const other = useFileTree.getState().compareWith;
        return !other || idOf(other) === idOf(on[0]!);
      },
      run: (on) => compareWithSelected(idOf(on[0]!)),
    },
  ],
  [
    { id: "cut", label: "Cut", code: "Mod+KeyX", shows: (on, _at, where) => where !== "tab" && on.length > 0, off: (on) => !anyInside(on), run: (on) => hold("cut", on) },
    { id: "copy", label: "Copy", code: "Mod+KeyC", shows: (on, _at, where) => where !== "tab" && on.length > 0, off: (on) => !anyInside(on), run: (on) => hold("copy", on) },
    {
      id: "paste",
      label: "Paste",
      code: "Mod+KeyV",
      shows: (on, _at, where) => where !== "tab" && on.length <= 1,
      off: () => useFileTree.getState().held === null,
      run: (_on, at) => void paste(at),
    },
  ],
  [
    { id: "duplicate", label: "Duplicate", shows: (on) => anyInside(on), run: (on) => void change({ cmd: "duplicate", entries: on.map(refOf) }) },
    { id: "copy-path", label: "Copy Path", code: "Alt+Mod+KeyC", shows: () => true, run: (on, at) => copyPaths(on.length ? on : [{ kind: "folder", folderId: at.folderId, path: at.dir }], false) },
    {
      id: "copy-relative-path",
      label: "Copy Relative Path",
      code: "Alt+Shift+Mod+KeyC",
      shows: () => true,
      run: (on, at) => copyPaths(on.length ? on : [{ kind: "folder", folderId: at.folderId, path: at.dir }], true),
    },
  ],
  [
    { id: "rename", label: "Rename…", code: "F2", shows: (on) => one(on) && anyInside(on), run: (on) => askName({ kind: "rename", target: on[0]! }) },
    { id: "trash", label: "Delete", code: "Mod+Backspace", shows: (on) => anyInside(on), run: (on) => trash(on) },
  ],
  [
    {
      id: "star",
      label: (on) => (useLibrary.getState().files[idOf(filesIn(on)[0]!)]?.starred ? "Unstar" : "Star"),
      shows: (on) => allFiles(on) && on.every((t) => useLibrary.getState().files[idOf(t)]),
      run: (on) => toggleStar(on),
    },
    {
      id: "mark-read",
      label: "Mark as read",
      shows: (on) => allFiles(on) && on.some((t) => useUnread.getState().ids.has(idOf(t))),
      run: (on) => void markRead(on.map(idOf)),
    },
  ],
];

/** The keys of the tree that are not in the menu. */
const KEY_ONLY: Action[] = [
  { id: "undo", label: "Undo", code: "Mod+KeyZ", shows: () => true, run: () => void undo() },
  { id: "redo", label: "Redo", code: "Shift+Mod+KeyZ", shows: () => true, run: () => void redo() },
];

/** "Mod+Alt+KeyC" and "Alt+Mod+KeyC" are the same key. */
function sameKey(a: string, b: string): boolean {
  const parts = (code: string) => {
    const list = code.split("+");
    return `${list.slice(0, -1).sort().join("+")}+${list.at(-1)}`;
  };
  return parts(a) === parts(b);
}

const labelOf = (action: Action, on: TreeTarget[]): string => (typeof action.label === "function" ? action.label(on) : action.label);

function menu(on: TreeTarget[], at: TreePlace, where: TreeMenuPlace): TreeMenuItem[][] {
  return GROUPS.map((group) =>
    group
      .filter((action) => action.shows(on, at, where))
      .map((action) => ({
        id: action.id,
        label: labelOf(action, on),
        ...(action.code && { keys: shown(action.code) }),
        disabled: action.off?.(on, at) ?? false,
        run: () => action.run(on, at),
        ...(action.submenu && { submenu: action.submenu(on) }),
      })),
  );
}

function key(code: string, on: TreeTarget[], at: TreePlace): boolean {
  // Open (↩) stays the tree's own key, and ⇧⌥F its own too.
  for (const action of [...GROUPS.flat(), ...KEY_ONLY]) {
    if (!action.code || action.id === "open" || action.id === "search-folder" || !sameKey(action.code, code)) continue;
    const anyRows = KEY_ONLY.includes(action) || action.id === "paste";
    if (!anyRows && on.length === 0) return false;
    if (!anyRows && !action.shows(on, at, "tree")) return true;
    // With no row to paste, ⌘V is the window's: it may hold a link to GitHub.
    if (action.off?.(on, at)) return action.id !== "paste";
    action.run(on, at);
    return true;
  }
  return false;
}

/** The menu and keys of one file or folder outside the tree (a tab, a breadcrumb). */
export function menuFor(target: TreeTarget, where: Exclude<TreeMenuPlace, "tree">): TreeMenuItem[][] {
  const at = target.kind === "folder" ? { folderId: target.folderId, dir: target.path } : { folderId: target.folderId, dir: parentOf(target.path) };
  return menu([target], at, where);
}

/** The switch is kept per project by main. */
async function loadShowAll(): Promise<void> {
  try {
    const listings = await bridge.edit({ cmd: "listing" });
    useFileTree.setState({ showAll: listings[0]?.showAll ?? false });
  } catch {
    // No project folder yet: the switch reads off.
  }
}

/** The desktop's file actions in the sidebar tree. */
export const fileTree: TreeFiles = {
  menu,
  key,
  checkName: async (naming, name) => nameProblem(naming, name),
  commitName,
  async move(on, to, copy) {
    const rows = copy ? on : inside(on);
    // Nothing moves into itself or where it already is.
    const moving = rows.filter((t) => !(t.folderId === to.folderId && (parentOf(t.path) === to.dir || (t.kind === "folder" && (to.dir === t.path || to.dir.startsWith(`${t.path}/`))))));
    if (moving.length === 0) return;
    if (copy) await change({ cmd: "copy", entries: moving.map(refOf), to: refOfPlace(to), keepBoth: true });
    else await change({ cmd: "move", entries: moving.map(refOf), to: refOfPlace(to) });
  },
  async dropIn(files, to) {
    const paths = files.map((file) => bridge.pathForDrop(file)).filter(Boolean);
    if (paths.length === 0) return useWindow.getState().notify("Only files and folders from this Mac can be dropped here.");
    const entries: EntryRef[] = paths.map((path) => ({ path }));
    await change({ cmd: "copy", entries, to: refOfPlace(to), keepBoth: true });
  },
  useCut: () => useFileTree((s) => s.cut),
  useShowAll() {
    const on = useFileTree((s) => s.showAll);
    useEffect(() => {
      if (on === null) void loadShowAll();
    }, [on]);
    return on ?? false;
  },
  async setShowAll(on) {
    // The tree follows with main's files-changed.
    const listings = await attempt(bridge.edit({ cmd: "show-all", on }));
    if (listings) useFileTree.setState({ showAll: listings[0]?.showAll ?? on });
  },
  useEmptyDirs() {
    const folders = useLibrary((s) => s.folders);
    // The snapshots change with the folders.
    return useMemo(() => (folders ? emptyFoldersNow() : {}), [folders]);
  },
};

/** Collapses every folder of the tree (the sidebar's Collapse All). */
export const collapseAll = (): void => setAllOpen(false);

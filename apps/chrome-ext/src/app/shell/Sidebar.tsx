import { memo, useMemo, useRef, useState, useEffect, useLayoutEffect } from "react";
import {
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCopy,
  Eye,
  FileCode2,
  FilePlus,
  FileText,
  FolderOpen,
  FolderPlus,
  Globe,
  MoreHorizontal,
  Pencil,
  RotateCw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { useWebRecents, removeWebRecent, clearWebRecents, type WebRecent } from "../webRecents";
import { useSettings } from "../settings";
import { useShellUi } from "../shellUi";
import { getHost } from "../host";
import { isInjectMode } from "../urlSync";
import {
  useLibrary,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  type LibraryFile,
} from "../store";
import { restoreFolder } from "../fs";
import { sessionHandles } from "../sessionHandles";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { MENU_ROW, MENU_ROW_ACTIVE, MENU_SEPARATOR } from "@/components/ui/menu-styles";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { FolderMenu, type FolderMenuAt } from "./FolderMenu";
import { FolderRootPath } from "./FolderRootPath";
import { FolderTree, visibleLines, type TreeLine } from "./sidebarTree";
import { cn } from "@/lib/utils";
import type { TreeFiles, TreePlace } from "../host/treeFiles";
import { NameField } from "./tree/NameField";
import { TreeMenu } from "./tree/TreeMenu";
import { keyOf, placeOf, rowsFor, targetOf } from "./tree/targets";
import { TREE_DRAG, chordOf, closeMenu, folderKey, openMenu, selectRow, startNaming, takenDrops, useTree } from "./tree/treeState";

// --- Sidebar tree geometry (all values in px) -----------------------------
// Rail positions are DERIVED from these primitives rather than hand-tuned, so
// nudging the chevron size or header padding keeps every guide rail aligned.

// Width of a disclosure chevron in a row. Matches Tailwind `size-3` (12px) on
// the ChevronRight icons; `SECTION_CHEVRON` is `size-3` on the section header.
const CHEVRON_SIZE = 12;
// Left padding of a section HEADER row (Tailwind `px-2` = 8px). A section's
// direct children indent past this so they read as owned by the header.
const SECTION_PAD_LEFT = 8;

// Tree-row indentation. Each nesting level shifts a row right by INDENT_STEP
// from INDENT_BASE. INDENT_BASE is intentionally larger than the section
// header's content offset so depth-0 rows sit clearly RIGHT of the header
// chevron + title (i.e. visibly inside the section).
const INDENT_BASE = 22;
const INDENT_STEP = 16;
const rowPadLeft = (depth: number) => INDENT_BASE + depth * INDENT_STEP;

// A guide rail is drawn at the CENTRE of the chevron it hangs from, so the
// vertical line visually descends from the disclosure triangle to its
// children. Two origins: the section header (fixed) and a nested folder row
// (depth-dependent).
const SECTION_RAIL_LEFT = SECTION_PAD_LEFT + CHEVRON_SIZE / 2;
const treeRailLeft = (depth: number) => rowPadLeft(depth) + CHEVRON_SIZE / 2;

// Single source of truth for tree-row typography. Every clickable row in the
// tree (file rows, web-doc rows, folder rows) shares this so the tree renders
// at ONE consistent size, VS Code-style — change it here, not per row.
const TREE_ROW_TEXT = "text-[13px] leading-tight";

/** What the folder trees show of a file. */
const TREE_FIELDS = ["id", "name", "ext", "path", "folderId", "missing", "starred", "size", "sourceUrl"] as const;

/** True when two file maps draw the same folder trees. */
/** About the double-click time of the system. */
const DOUBLE_CLICK_MS = 500;

/**
 * `value`, except that a change coming within the double-click time of a press
 * in the sidebar waits until that time is over. The first click of a double
 * click opens a file, which adds it to Recent; Recent growing at once would
 * move the tree under the pointer, and the second click would land on the row
 * above.
 */
function useHeldAfterPress<T>(value: T, lastPress: { readonly current: number }): T {
  const [shown, setShown] = useState(value);
  useLayoutEffect(() => {
    const wait = lastPress.current + DOUBLE_CLICK_MS - Date.now();
    if (wait <= 0) return setShown(value);
    const timer = window.setTimeout(() => setShown(value), wait);
    return () => window.clearTimeout(timer);
  }, [value, lastPress]);
  return shown;
}

function sameTrees(a: Record<string, LibraryFile>, b: Record<string, LibraryFile>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const id of keys) {
    const x = a[id]!, y = b[id];
    if (x === y) continue;
    if (!y || TREE_FIELDS.some((field) => x[field] !== y[field])) return false;
  }
  return true;
}

export function Sidebar() {
  const files = useLibrary((s) => s.files);
  // Opening a tab stamps the time on its file (and caches its text), which
  // gives `files` a new identity. The folder trees show neither, so they keep
  // the map they were built from instead of sorting thousands of paths on
  // every tab switch.
  const treeFilesRef = useRef(files);
  if (treeFilesRef.current !== files && !sameTrees(treeFilesRef.current, files)) treeFilesRef.current = files;
  const treeFiles = treeFilesRef.current;
  const folders = useLibrary((s) => s.folders);
  const activeId = useLibrary((s) => s.activeFileId);
  const setActive = useLibrary((s) => s.setActive);
  // When the pointer was last pressed in the sidebar, see useHeldAfterPress.
  const lastPress = useRef(0);
  const recent = useHeldAfterPress(useLibrary((s) => s.recentIds), lastPress);
  const sessionRev = useLibrary((s) => s.sessionRev);
  const removeFile = useLibrary((s) => s.removeFile);
  const rescanFolder = useLibrary((s) => s.rescanFolder);
  const setFolderLabel = useLibrary((s) => s.setFolderLabel);
  const requestScopedSearch = useLibrary((s) => s.requestScopedSearch);
  const clearAll = useLibrary((s) => s.clearAll);
  const clearRecent = useLibrary((s) => s.clearRecent);
  const clearDropped = useLibrary((s) => s.clearDropped);
  const collapsed = useLibrary((s) => s.sidebarTreeCollapsed);
  const setTreeCollapsed = useLibrary((s) => s.setSidebarTreeCollapsed);
  const sectionOpen = useLibrary((s) => s.sidebarSections);
  const setSectionOpen = useLibrary((s) => s.setSidebarSection);
  const webRecents = useWebRecents();
  const revealRequest = useLibrary((s) => s.revealRequest);
  const [needsPermission, setNeedsPermission] = useState<Record<string, boolean>>({});
  const [folderQuery, setFolderQuery] = useState<Record<string, string>>({});
  // Per-folder toggle for the "tools" strip (root-path setter + quick filter).
  // Hidden by default — they otherwise eat vertical space in every section.
  // Revealed via the sliders icon in the folder header.
  const [folderTools, setFolderTools] = useState<Record<string, boolean>>({});

  // A command asked for a folder's filter: open its section and tools strip.
  const folderFilter = useShellUi((s) => s.folderFilter);
  useEffect(() => {
    if (!folderFilter) return;
    const { folderId } = folderFilter;
    setSectionOpen(`folder:${folderId}`, true);
    setFolderTools((t) => ({ ...t, [folderId]: true }));
    const frame = requestAnimationFrame(() => {
      document.querySelector<HTMLInputElement>(`[data-folder-filter="${CSS.escape(folderId)}"]`)?.focus();
      // Not before: a change of this value cancels the frame.
      useShellUi.setState({ folderFilter: null });
    });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folderFilter?.rev]);

  const { caps, text } = getHost();
  // A single file can't leave a folder the host manages: it would be back on
  // the next change on disk.
  const onRemoveFile = caps.managedLibrary
    ? undefined
    : (id: string) => void removeFile(id);

  const starred = useMemo(
    () => Object.values(files).filter((f) => f.starred),
    [files]
  );

  const fileCount = useMemo(
    () => Object.values(treeFiles).filter((f) => !f.missing).length,
    [treeFiles]
  );

  const foldersFirst = useSettings((s) => s.settings.sidebar.foldersFirst);

  // The host's file actions: menus, names typed in the tree, dragging. The
  // extension has none, and its tree only reads.
  const fileOps = getHost().sidebar?.files;
  const emptyDirs = (fileOps?.useEmptyDirs ?? noDirs)();

  // Each folder's tree is kept, and a change on disk only puts the files that
  // came or went in their place, instead of sorting thousands of paths again.
  const treesRef = useRef(new Map<string, FolderTree>());
  const folderTrees = useMemo(() => {
    const byFolder = new Map<string, LibraryFile[]>();
    for (const f of Object.values(treeFiles)) {
      if (!f.folderId || f.missing) continue;
      const list = byFolder.get(f.folderId);
      if (list) list.push(f);
      else byFolder.set(f.folderId, [f]);
    }
    const trees = treesRef.current;
    for (const id of trees.keys()) if (!folders[id]) trees.delete(id);
    return Object.values(folders).map((folder) => {
      let tree = trees.get(folder.id);
      if (tree?.foldersFirst !== foldersFirst) {
        tree = new FolderTree(foldersFirst);
        trees.set(folder.id, tree);
      }
      const list = byFolder.get(folder.id) ?? [];
      tree.update(list, emptyDirs[folder.id] ?? NO_DIRS);
      return { folder, tree, count: list.length };
    });
  }, [folders, treeFiles, foldersFirst, emptyDirs]);

  // The lines to draw stay the same array until the tree or an open folder changes.
  const linesRef = useRef(new Map<string, { tree: FolderTree; version: number; collapsed: Record<string, boolean>; lines: TreeLine[] }>());
  const linesOf = (folderId: string, tree: FolderTree): TreeLine[] => {
    const hit = linesRef.current.get(folderId);
    if (hit && hit.tree === tree && hit.version === tree.version && hit.collapsed === collapsed) return hit.lines;
    const lines = visibleLines(folderId, tree.root, collapsed);
    linesRef.current.set(folderId, { tree, version: tree.version, collapsed, lines });
    return lines;
  };

  // Count how many folders share each name. When a name appears more
  // than once (common when dropping multiple `docs/` from different
  // repos), we disambiguate with the parent dir of rootPath in the
  // section title. Otherwise titles stay clean.
  const folderNameCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of Object.values(folders)) {
      counts[f.name] = (counts[f.name] ?? 0) + 1;
    }
    return counts;
  }, [folders]);

  // Same idea for files — when two `SKILL.md` (or `README.md`) end up
  // in Recent / Starred / Dropped, the rows are indistinguishable. Only
  // tag rows whose name appears more than once across the whole library.
  const fileNameCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const f of Object.values(files)) {
      counts[f.name] = (counts[f.name] ?? 0) + 1;
    }
    return counts;
  }, [files]);

  const fileSubtitleFor = (file: LibraryFile): string | undefined => {
    if ((fileNameCounts[file.name] ?? 0) <= 1) return undefined;

    // (1) file:// intercept or Finder drag-drop with text/uri-list:
    //     sourceUrl holds the absolute path. Show the last 2 parent
    //     segments — enough to identify which repo the file is from.
    if (file.sourceUrl && file.sourceUrl.startsWith("file://")) {
      try {
        const abs = decodeURIComponent(new URL(file.sourceUrl).pathname);
        const segs = abs.split("/").filter(Boolean);
        const parent = segs.slice(-3, -1).join("/"); // last 2 dirs above filename
        if (parent) return parent;
      } catch {
        /* fall through */
      }
    }

    // (2) Inside a library folder — show folder + relative parent path.
    const folderName = file.folderId
      ? folders[file.folderId]?.name
      : undefined;
    const segs = file.path.split("/").filter(Boolean);
    const parent = segs.slice(0, -1).join("/");
    if (folderName && parent) return `${folderName}/${parent}`;
    if (folderName) return folderName;
    if (parent) return parent;

    // (3) True loose drop with no path metadata — distinguish by size +
    //     drop time so at least the row isn't a literal dupe.
    const sizeKb = file.size ? `${Math.max(1, Math.round(file.size / 1024))} KB` : "";
    const ts = file.lastOpenedAt
      ? new Date(file.lastOpenedAt).toLocaleString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        })
      : "";
    const tail = [sizeKb, ts].filter(Boolean).join(" · ");
    return tail || "Dropped";
  };

  const orphanFiles = useMemo(
    () => Object.values(files).filter((f) => !f.folderId),
    [files]
  );

  useEffect(() => {
    const missing: Record<string, boolean> = {};
    for (const f of Object.values(folders)) {
      // Drop-folders live entirely in IndexedDB — no FS handle to reconnect.
      if (f.kind === "drop") continue;
      if (!sessionHandles.has(f.id)) missing[f.id] = true;
    }
    setNeedsPermission(missing);
  }, [folders, sessionRev]);

  // Reveal active file in sidebar — driven by store.revealRequest counter.
  // The store opens the right sections + uncollapses parent folders before
  // bumping the counter, so by the time this effect runs React has rendered
  // the new tree state and the row exists in the DOM. rAF gives the browser
  // one paint to lay out the rows so scrollIntoView lands on the final pos.
  // Only drawn rows exist, so the row's folder scrolls to it (FolderRows).
  const [scrollTo, setScrollTo] = useState<ScrollRequest | null>(null);
  const showLine = (key: string, how: Pick<ScrollRequest, "center" | "flash">) => setScrollTo((r) => ({ key, ...how, rev: (r?.rev ?? 0) + 1 }));
  useEffect(() => {
    if (revealRequest === 0) return;
    if (!activeId) return;
    showLine(activeId, { center: true, flash: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealRequest]);

  // The host's sidebar: keys, a cursor, following the shown file, unread dots.
  const parts = getHost().sidebar;
  const unread = (parts?.useUnread ?? noUnread)();
  const [cursor, setCursor] = useState<string | null>(null);
  const [treeFocused, setTreeFocused] = useState(false);
  // A folder's right-click menu, where the host can search in a folder.
  const [folderMenu, setFolderMenu] = useState<FolderMenuAt | null>(null);
  const typed = useRef({ text: "", at: 0 });
  const followFile = useSettings((s) => s.settings.sidebar.followFile) && parts !== undefined;
  useEffect(() => {
    if (!followFile || !activeId) return;
    const file = useLibrary.getState().files[activeId];
    if (!file?.folderId) return;
    openPathTo(file);
    setCursor(activeId);
    showLine(activeId, { center: false, flash: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, followFile]);

  /** Opens the folder section and every parent folder of `file`. */
  const openPathTo = (file: LibraryFile) => {
    const s = useLibrary.getState();
    const section = `folder:${file.folderId}`;
    const shut: string[] = [];
    for (let at = file.path.indexOf("/"); at !== -1; at = file.path.indexOf("/", at + 1)) {
      if (s.sidebarTreeCollapsed[file.path.slice(0, at)]) shut.push(file.path.slice(0, at));
    }
    if (shut.length === 0 && s.sidebarSections[section] !== false) return;
    const tree = { ...s.sidebarTreeCollapsed };
    for (const path of shut) tree[path] = false;
    s.setSidebarCollapseState({ ...s.sidebarSections, [section]: true }, tree);
  };

  // Keys go to the tree itself, not to a row's button: a row that scrolls
  // out of view or closes with its folder would take the focus with it.
  const treeRef = useRef<HTMLDivElement>(null);
  const keepKeys = () => {
    if (parts && treeRef.current && document.activeElement !== treeRef.current) treeRef.current.focus({ preventScroll: true });
  };

  const openFile = (id: string, how: "preview" | "keep") => {
    setCursor(id);
    keepKeys();
    if (parts) parts.open(id, how);
    else void setActive(id);
  };

  /** Every drawn line of the folder trees, in order. */
  const allLines = (): TreeLine[] =>
    folderTrees.flatMap(({ folder, tree }) =>
      getSectionOpen(`folder:${folder.id}`) && !(folderQuery[folder.id] ?? "").trim() ? linesOf(folder.id, tree) : []
    );

  // Arrow keys, Enter, Space and typing a name, as in VS Code's tree.
  const onTreeKey = (e: React.KeyboardEvent) => {
    // ⇧⌥F: search in the selected folder, or in the folder of the selected file.
    if (parts?.searchFolder && e.code === "KeyF" && e.altKey && e.shiftKey && !e.metaKey && !e.ctrlKey && cursor) {
      const line = allLines().find((l) => l.key === cursor);
      const file = line?.id ? useLibrary.getState().files[line.id] : undefined;
      const folderId = line?.kind === "folder" ? cursor.slice(0, cursor.length - line.path.length - 1) : file?.folderId;
      if (line && folderId) {
        e.preventDefault();
        parts.searchFolder(folderId, line.kind === "folder" ? line.path : line.path.split("/").slice(0, -1).join("/"));
      }
      return;
    }
    if (fileOps && !(e.target as HTMLElement).closest("input, textarea")) {
      if ((e.key === "F10" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) || e.key === "ContextMenu") {
        e.preventDefault();
        return openMenuAtCursor();
      }
      const rows = targetsOf(keyRows());
      const at = rows[0] ? placeOf(rows[0]) : defaultPlace();
      if (at && fileOps.key(chordOf(e), rows, at)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.key === "Escape" && selected.size > 1) {
        e.preventDefault();
        useTree.setState({ selected: new Set(cursor ? [cursor] : []), anchor: cursor });
        return;
      }
    }
    if (!parts || e.metaKey || e.ctrlKey || e.altKey) return;
    if ((e.target as HTMLElement).closest("input, textarea")) return;
    const lines = allLines();
    if (lines.length === 0) return;
    const known = lines.findIndex((l) => l.key === cursor);
    const at = Math.max(0, known);
    const line = lines[at]!;
    const go = (i: number) => {
      const next = lines[Math.min(Math.max(i, 0), lines.length - 1)]!;
      setCursor(next.key);
      // ⇧ with an arrow selects on to the row, as in Finder.
      if (fileOps) selectRow(next.key, e.shiftKey ? "range" : "only", lineKeys);
      showLine(next.key, { center: false, flash: false });
    };
    const setOpen = (open: boolean) => setTreeCollapsed(line.path, !open);
    // Any other key starts a new name to type.
    if (e.key.length !== 1 || e.key === " ") typed.current.text = "";
    switch (e.key) {
      case "ArrowDown":
        go(known === -1 ? 0 : at + 1);
        break;
      case "ArrowUp":
        go(at - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(lines.length - 1);
        break;
      case "ArrowRight":
        if (line.kind !== "folder") return;
        if (collapsed[line.path]) setOpen(true);
        else go(at + 1);
        break;
      case "ArrowLeft":
        if (line.kind === "folder" && !collapsed[line.path]) setOpen(false);
        else {
          let up = at - 1;
          while (up >= 0 && lines[up]!.depth >= line.depth) up--;
          if (up >= 0 && line.depth > 0) go(up);
        }
        break;
      case "Enter":
        if (line.kind === "file") openFile(line.id!, "keep");
        else setOpen(!!collapsed[line.path]);
        break;
      case " ":
        if (line.kind === "file") openFile(line.id!, "preview");
        else setOpen(!!collapsed[line.path]);
        break;
      default: {
        if (e.key.length !== 1) return;
        // Typing letters jumps to the next name that starts with them.
        const now = Date.now();
        const t = typed.current;
        t.text = now - t.at < 800 ? t.text + e.key.toLowerCase() : e.key.toLowerCase();
        t.at = now;
        const from = t.text.length === 1 ? at + 1 : at;
        for (let i = 0; i < lines.length; i++) {
          const index = (from + i) % lines.length;
          if (lines[index]!.name.toLowerCase().startsWith(t.text)) {
            go(index);
            break;
          }
        }
      }
    }
    e.preventDefault();
    keepKeys();
  };


  // --- File actions, where the host has them ---------------------------------
  const selected = useTree((s) => s.selected);
  const treeMenu = useTree((s) => s.menu);
  const naming = useTree((s) => s.naming);
  const showAll = (fileOps?.useShowAll ?? notOn)();
  const lineKeys = () => allLines().map((l) => l.key);
  const targetsOf = (keys: readonly string[]) => {
    const { files: all, folders: dirs } = useLibrary.getState();
    return keys.flatMap((k) => targetOf(k, all, dirs) ?? []);
  };
  /** Where something new goes when no row says: the cursor row's folder, else the first folder. */
  const defaultPlace = (): TreePlace | null => {
    const on = cursor ? targetsOf([cursor])[0] : undefined;
    if (on) return placeOf(on);
    const first = folderTrees[0]?.folder.id;
    return first ? { folderId: first, dir: "" } : null;
  };
  /** The rows keys act on: the selection with the cursor row in it, or the cursor row. */
  const keyRows = (): string[] => (cursor ? rowsFor(cursor, selected) : [...selected]);
  const placeOfLine = (folderId: string, line: TreeLine): TreePlace => ({
    folderId,
    dir: line.kind === "folder" ? line.path : line.path.split("/").slice(0, -1).join("/"),
  });

  /** The right-click menu of a row (`key`), or of the empty part of a folder (`key` null). */
  const openRowMenu = (key: string | null, at: TreePlace, x: number, y: number) => {
    if (!fileOps) return;
    if (key) {
      if (!selected.has(key)) useTree.setState({ selected: new Set([key]), anchor: key });
      setCursor(key);
    }
    const keys = key ? rowsFor(key, useTree.getState().selected) : [];
    openMenu({ x, y, on: targetsOf(keys), at, back: treeRef.current });
  };
  /** ⇧F10 or the menu key: the menu under the cursor row. */
  const openMenuAtCursor = () => {
    const row = cursor ? treeRef.current?.querySelector<HTMLElement>(`[data-tree-line="${CSS.escape(cursor)}"]`) : null;
    const box = (row ?? treeRef.current)?.getBoundingClientRect();
    const target = cursor ? targetsOf([cursor])[0] : undefined;
    const at = target ? placeOf(target) : defaultPlace();
    if (!box || !at) return;
    openRowMenu(target ? cursor : null, at, box.left + 24, row ? box.bottom : box.top);
  };
  /** Right-click where no row is: the menu of the folder it is in. */
  const onEmptyMenu = (e: React.MouseEvent) => {
    if (!fileOps || e.defaultPrevented) return;
    // Below every folder: the last project folder.
    const folderId = (e.target as HTMLElement).closest<HTMLElement>("[data-folder-section]")?.dataset.folderSection ?? folderTrees.at(-1)?.folder.id;
    const at = folderId ? { folderId, dir: "" } : null;
    if (!at) return;
    e.preventDefault();
    openRowMenu(null, at, e.clientX, e.clientY);
  };
  const menuTitle = (menu: NonNullable<typeof treeMenu>): string => {
    if (menu.on.length > 1) return `${menu.on.length} items`;
    const folder = folders[(menu.on[0] ?? menu.at).folderId];
    const path = menu.on[0]?.path ?? menu.at.dir;
    return path ? path.split("/").pop()! : (folder?.label ?? folder?.name ?? "");
  };

  /** A click with ⌘ or ⇧ selects rows and opens nothing; a plain click selects the row alone. */
  const onRowClick = (line: TreeLine, e: React.MouseEvent): boolean => {
    if (!fileOps) return false;
    if (e.metaKey || e.shiftKey) {
      selectRow(line.key, e.shiftKey ? "range" : "toggle", lineKeys);
      setCursor(line.key);
      keepKeys();
      return true;
    }
    selectRow(line.key, "only", lineKeys);
    return false;
  };

  // A name to type: its folder opens and comes into view.
  const namingAt = !naming
    ? null
    : naming.kind === "rename"
      ? { folderId: naming.target.folderId, dir: naming.target.path.split("/").slice(0, -1).join("/"), row: naming.target }
      : { folderId: naming.at.folderId, dir: naming.at.dir, row: null };
  const namingSpot = namingAt && `${namingAt.folderId}/${namingAt.dir}/${namingAt.row?.path ?? ""}`;
  useEffect(() => {
    if (!namingAt) return;
    const s = useLibrary.getState();
    const tree = { ...s.sidebarTreeCollapsed };
    const steps = namingAt.dir ? namingAt.dir.split("/") : [];
    for (let i = 1; i <= steps.length; i++) tree[steps.slice(0, i).join("/")] = false;
    s.setSidebarCollapseState({ ...s.sidebarSections, [`folder:${namingAt.folderId}`]: true }, tree);
    const key = namingAt.row ? keyOf(namingAt.row, s.files) : namingAt.dir ? folderKey(namingAt.folderId, namingAt.dir) : null;
    if (key) requestAnimationFrame(() => showLine(key, { center: false, flash: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namingSpot]);

  // Dragging rows to move them (⌥ copies), and files from Finder onto a folder.
  const hoverOpen = useRef<{ key: string; timer: number } | null>(null);
  const stopHoverOpen = () => {
    if (hoverOpen.current) window.clearTimeout(hoverOpen.current.timer);
    hoverOpen.current = null;
  };
  const endDrag = () => {
    stopHoverOpen();
    if (useTree.getState().dropOn) useTree.setState({ dropOn: null });
  };
  const dragStart = (line: TreeLine, e: React.DragEvent) => {
    if (!selected.has(line.key)) useTree.setState({ selected: new Set([line.key]), anchor: line.key });
    e.dataTransfer.setData(TREE_DRAG, JSON.stringify(rowsFor(line.key, useTree.getState().selected)));
    e.dataTransfer.effectAllowed = "copyMove";
  };
  /** `folderRow`: a folder row or header, the only places a drop from Finder goes. */
  const dragOver = (to: TreePlace, folderRow: boolean, e: React.DragEvent) => {
    const inner = e.dataTransfer.types.includes(TREE_DRAG);
    if (!inner && !(folderRow && e.dataTransfer.types.includes("Files"))) return endDrag();
    e.preventDefault();
    takenDrops.add(e.nativeEvent);
    e.dataTransfer.dropEffect = inner && !e.altKey ? "move" : "copy";
    const key = folderKey(to.folderId, to.dir);
    if (useTree.getState().dropOn !== key) useTree.setState({ dropOn: key });
    // A closed folder opens after the pointer rests on it a moment.
    if (!to.dir || !collapsed[to.dir]) return stopHoverOpen();
    if (hoverOpen.current?.key === key) return;
    stopHoverOpen();
    hoverOpen.current = { key, timer: window.setTimeout(() => setTreeCollapsed(to.dir, false), HOVER_OPEN_MS) };
  };
  const dropOnto = (to: TreePlace, folderRow: boolean, e: React.DragEvent) => {
    endDrag();
    if (!fileOps) return;
    const raw = e.dataTransfer.getData(TREE_DRAG);
    if (raw) {
      e.preventDefault();
      takenDrops.add(e.nativeEvent);
      const keys: unknown = JSON.parse(raw);
      if (Array.isArray(keys)) void fileOps.move(targetsOf(keys.filter((k): k is string => typeof k === "string")), to, e.altKey);
    } else if (folderRow && e.dataTransfer.files.length > 0) {
      e.preventDefault();
      takenDrops.add(e.nativeEvent);
      void fileOps.dropIn([...e.dataTransfer.files], to);
    }
  };
  const dropOn = useTree((s) => s.dropOn);
  // A drop on a project folder's header lands in its top level.
  const dropOnRoot = dropOn?.endsWith("/") ? dropOn.slice(0, -1) : null;

  /** Asks for the name of a new file or folder: in the cursor row's folder, else the first. */
  const askNew = (kind: "file" | "folder") => {
    const at = defaultPlace();
    if (at) startNaming({ kind, at });
  };

  const rowDrag = (folderId: string) =>
    fileOps && {
      start: dragStart,
      over: (line: TreeLine, e: React.DragEvent) => dragOver(placeOfLine(folderId, line), line.kind === "folder", e),
      drop: (line: TreeLine, e: React.DragEvent) => dropOnto(placeOfLine(folderId, line), line.kind === "folder", e),
      end: endDrag,
    };

  const reconnect = async (folderId: string) => {
    const folder = useLibrary.getState().folders[folderId];
    if (!folder) return;
    const res = await restoreFolder(folder);
    if (res) {
      sessionHandles.register(folder.id, res.handle, res.fileHandles);
      setNeedsPermission((p) => ({ ...p, [folderId]: false }));
      useLibrary.setState((s) => ({ sessionRev: s.sessionRev + 1 }));
      // Backfill the offline cache now that we hold live handles, so this is
      // the LAST reconnect: after this, reloads read cached text instead of
      // demanding permission again.
      void useLibrary.getState().cacheFolderContent(folder.id);
    }
  };

  const isEmpty =
    Object.keys(files).length === 0 && Object.keys(folders).length === 0;

  const getSectionOpen = (key: string) => sectionOpen[key] ?? true;

  const sidebarWidth = useLibrary((s) => s.sidebarWidth);

  return (
    <aside
      aria-label="Files"
      className="bg-sidebar text-sidebar-foreground flex h-full shrink-0 flex-col overflow-hidden"
      style={{ width: sidebarWidth, minWidth: SIDEBAR_MIN_WIDTH, maxWidth: SIDEBAR_MAX_WIDTH }}
    >
      {fileOps && folderTrees.length > 0 && (
        <div className="flex h-8 shrink-0 items-center gap-0.5 border-b px-2" data-tree-toolbar>
          <span className="text-muted-foreground min-w-0 flex-1 truncate px-1 text-[11px] font-semibold uppercase tracking-wider">Files</span>
          <ToolbarButton label="New File" onClick={() => askNew("file")}>
            <FilePlus className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton label="New Folder" onClick={() => askNew("folder")}>
            <FolderPlus className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton
            label={showAll ? "Show only documents" : "Show all files"}
            pressed={showAll}
            onClick={() => fileOps.setShowAll(!showAll)}
          >
            <Eye className="size-3.5" />
          </ToolbarButton>
          <ToolbarButton label="Collapse All" onClick={() => setAllOpen(false)}>
            <ChevronsDownUp className="size-3.5" />
          </ToolbarButton>
        </div>
      )}
      <ScrollArea className="min-h-0 w-full min-w-0 flex-1" onContextMenu={fileOps ? onEmptyMenu : undefined}>
        <div
          // pr-2.5 is the scrollbar's own width (ScrollBar's w-2.5): the bar
          // never lies over the buttons at the end of a row.
          className="flex w-full min-w-0 flex-col gap-0.5 py-2 pr-2.5 outline-none"
          style={{ maxWidth: sidebarWidth }}
          ref={treeRef}
          onPointerDownCapture={() => (lastPress.current = Date.now())}
          data-file-tree={parts ? "" : undefined}
          tabIndex={parts ? 0 : undefined}
          onKeyDown={parts ? onTreeKey : undefined}
          onFocus={parts ? () => setTreeFocused(true) : undefined}
          onBlur={parts ? (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setTreeFocused(false) : undefined}
          onDragLeave={fileOps ? (e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && endDrag() : undefined}
        >
          {isEmpty && caps.managedLibrary && (
            <div className="text-muted-foreground px-3 py-4 text-xs leading-relaxed">
              <div className="text-sidebar-foreground mb-1 text-[13px] font-medium">No folders yet</div>
              Drop a folder here, or click <b>{text.openFolder}</b>.
            </div>
          )}
          {isEmpty && !caps.managedLibrary && (
            <div className="text-muted-foreground px-3 py-4 text-xs leading-relaxed">
              <div className="text-sidebar-foreground mb-1 text-[13px] font-medium">
                No files yet
              </div>
              Drag &amp; drop a{" "}
              <code className="bg-muted rounded px-1 py-0.5 text-[11px]">
                .md
              </code>{" "}
              or{" "}
              <code className="bg-muted rounded px-1 py-0.5 text-[11px]">
                .mdx
              </code>{" "}
              file, or click <b>{text.openFolder}</b>.
            </div>
          )}

          {starred.length > 0 && (
            <Section
              title="Starred"
              open={getSectionOpen("starred")}
              onOpenChange={(v) => setSectionOpen("starred", v)}
            >
              {starred.map((f) => (
                <FileRow
                  key={f.id}
                  file={f}
                  active={f.id === activeId}
                  onClick={() => setActive(f.id)}
                  onRemove={onRemoveFile && (() => onRemoveFile(f.id))}
                  subtitle={fileSubtitleFor(f)}
                />
              ))}
            </Section>
          )}

          {recent.length > 0 && (
            <Section
              title="Recent"
              open={getSectionOpen("recent")}
              onOpenChange={(v) => setSectionOpen("recent", v)}
              onRemove={() => clearRecent()}
              removeLabel="Clear recent list"
            >
              {recent
                .map((id) => files[id])
                .filter(Boolean)
                .slice(0, 8)
                .map((f) => (
                  <FileRow
                    key={f.id}
                    file={f}
                    active={f.id === activeId}
                    onClick={() => setActive(f.id)}
                    onRemove={onRemoveFile && (() => onRemoveFile(f.id))}
                    subtitle={fileSubtitleFor(f)}
                  />
                ))}
            </Section>
          )}

          {webRecents.length > 0 && (
            <Section
              title="Web docs"
              open={getSectionOpen("web-recents")}
              onOpenChange={(v) => setSectionOpen("web-recents", v)}
              onRemove={() => clearWebRecents()}
              removeLabel="Clear web docs list"
            >
              {webRecents.slice(0, 10).map((r) => (
                <WebRecentRow
                  key={r.url}
                  recent={r}
                  onOpen={() => {
                    // In inject mode we're sitting on a host page — navigate
                    // the current tab. In the standalone app, open in a new
                    // tab so the user keeps their library context.
                    if (isInjectMode()) {
                      window.location.href = r.url;
                    } else {
                      window.open(r.url, "_blank");
                    }
                  }}
                  onRemove={() => removeWebRecent(r.url)}
                />
              ))}
            </Section>
          )}

          {folderTrees.map(({ folder, tree, count }) => {
            const displayName = folder.label || (
              folderNameCounts[folder.name] > 1
                ? `${folder.name} (${parentDirOf(folder.rootPath) ?? folder.id.slice(0, 6)})`
                : folder.name
            );
            return (
            <Section
              key={folder.id}
              title={displayName}
              badge={String(count)}
              open={getSectionOpen(`folder:${folder.id}`)}
              onOpenChange={(v) => setSectionOpen(`folder:${folder.id}`, v)}
              onRescan={
                folder.kind === "fsa" && !needsPermission[folder.id]
                  ? async () => {
                      await rescanFolder(folder.id);
                    }
                  : undefined
              }
              rescanLabel={`Rescan ${displayName} for changes on disk`}
              onRename={(next) => setFolderLabel(folder.id, next || null)}
              renameInitial={folder.label ?? folder.name}
              onSearch={() => (parts?.searchFolder ? parts.searchFolder(folder.id, "") : requestScopedSearch(folder.id))}
              searchLabel={parts?.searchFolder ? `Search in this folder (${displayName})` : `Search inside ${displayName}`}
              folderId={folder.id}
              dropping={dropOnRoot === folder.id}
              headerDrop={
                fileOps && {
                  onDragOver: (e) => dragOver({ folderId: folder.id, dir: "" }, true, e),
                  onDrop: (e) => dropOnto({ folderId: folder.id, dir: "" }, true, e),
                }
              }
              onContextMenu={
                fileOps
                  ? (e) => {
                      e.preventDefault();
                      openMenu({ x: e.clientX, y: e.clientY, on: [{ kind: "folder", folderId: folder.id, path: "" }], at: { folderId: folder.id, dir: "" }, back: treeRef.current });
                    }
                  : parts?.searchFolder
                  ? (e) => {
                      e.preventDefault();
                      setFolderMenu({ folderId: folder.id, dir: "", name: displayName, x: e.clientX, y: e.clientY });
                    }
                  : undefined
              }
              extrasOpen={folderTools[folder.id] ?? false}
              onToggleExtras={() =>
                setFolderTools((t) => ({
                  ...t,
                  [folder.id]: !(t[folder.id] ?? false),
                }))
              }
              extrasLabel={
                caps.realPaths ? "Show / hide filter" : "Show / hide root path + filter"
              }
              onRemove={() => removeFolderAfterAsking(folder.id, displayName)}
            >
              {parts?.FolderNote && <parts.FolderNote folderId={folder.id} />}
              {folder.missing && (
                <div className="text-muted-foreground px-3 pb-1.5 text-[11px] leading-snug">
                  This folder is not on disk right now:{" "}
                  <span className="text-sidebar-foreground break-all">
                    {folder.rootPath}
                  </span>
                  . Its files show up here again when it is back.
                </div>
              )}
              {needsPermission[folder.id] && (
                <div className="px-2 pb-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 w-full justify-start gap-1.5 px-2 text-xs font-normal"
                    onClick={() => reconnect(folder.id)}
                  >
                    <RotateCw className="size-3" />
                    Reconnect folder
                  </Button>
                </div>
              )}
              {/* Tools strip: revealed via the sliders icon, or kept open
                  automatically while a filter query is active so the input
                  the user is typing into never vanishes under them. */}
              {(folderTools[folder.id] ||
                (folderQuery[folder.id] ?? "").length > 0) && (
                <>
                  {!caps.realPaths && <FolderRootPath folder={folder} />}
                  <FolderQuickFilter
                    folderId={folder.id}
                    value={folderQuery[folder.id] ?? ""}
                    onChange={(v) =>
                      setFolderQuery((q) => ({ ...q, [folder.id]: v }))
                    }
                    total={count}
                  />
                </>
              )}
              {(() => {
                const q = (folderQuery[folder.id] ?? "").trim().toLowerCase();
                if (!q) {
                  return (
                    <FolderRows
                      folderId={folder.id}
                      ops={fileOps}
                      lines={linesOf(folder.id, tree)}
                      files={treeFiles}
                      activeId={activeId}
                      cursor={treeFocused ? cursor : null}
                      unread={unread}
                      collapsed={collapsed}
                      scrollTo={scrollTo}
                      onToggle={(line) => {
                        setCursor(line.key);
                        keepKeys();
                        setTreeCollapsed(line.path, !collapsed[line.path]);
                      }}
                      onOpen={openFile}
                      onRemove={onRemoveFile}
                      onSearchFolder={parts?.searchFolder ? (line) => parts.searchFolder!(folder.id, line.path) : undefined}
                      onRowClick={fileOps ? onRowClick : undefined}
                      onFileMenu={fileOps ? (line, x, y) => openRowMenu(line.key, placeOfLine(folder.id, line), x, y) : undefined}
                      drag={rowDrag(folder.id) || undefined}
                      onNamed={keepKeys}
                      onFolderMenu={
                        fileOps
                          ? (line, x, y) => openRowMenu(line.key, placeOfLine(folder.id, line), x, y)
                          : parts?.searchFolder
                          ? (line, x, y) => setFolderMenu({ folderId: folder.id, dir: line.path, name: `${displayName}/${line.path}`, x, y })
                          : undefined
                      }
                    />
                  );
                }
                const folderFiles = Object.values(files).filter(
                  (f) =>
                    f.folderId === folder.id &&
                    (f.name.toLowerCase().includes(q) ||
                      f.path.toLowerCase().includes(q))
                );
                if (folderFiles.length === 0) {
                  return (
                    <div className="text-muted-foreground px-3 py-2 text-[11px] italic">
                      No matches in this folder
                    </div>
                  );
                }
                return folderFiles.slice(0, 200).map((f) => (
                  <FileRow
                    key={f.id}
                    file={f}
                    active={f.id === activeId}
                    onClick={() => setActive(f.id)}
                    onRemove={onRemoveFile && (() => onRemoveFile(f.id))}
                    subtitle={pathContext(f.path)}
                  />
                ));
              })()}
            </Section>
            );
          })}

          {orphanFiles.length > 0 && (
            <Section
              title="Dropped files"
              open={getSectionOpen("orphans")}
              onOpenChange={(v) => setSectionOpen("orphans", v)}
              badge={String(orphanFiles.length)}
              onRemove={() => {
                if (
                  confirm(
                    `Remove all ${orphanFiles.length} dropped file${orphanFiles.length === 1 ? "" : "s"}?\n\nFiles on disk are not touched.`
                  )
                )
                  clearDropped();
              }}
              removeLabel="Remove all dropped files"
            >
              {orphanFiles.map((f) => (
                <FileRow
                  key={f.id}
                  file={f}
                  active={f.id === activeId}
                  onClick={() => setActive(f.id)}
                  onRemove={onRemoveFile && (() => onRemoveFile(f.id))}
                  subtitle={fileSubtitleFor(f)}
                />
              ))}
            </Section>
          )}
        </div>
      </ScrollArea>
      {treeMenu && fileOps && (
        <TreeMenu
          x={treeMenu.x}
          y={treeMenu.y}
          groups={fileOps.menu(treeMenu.on, treeMenu.at, "tree")}
          title={menuTitle(treeMenu)}
          back={treeMenu.back}
          onClose={closeMenu}
        />
      )}
      {folderMenu && parts?.searchFolder && (
        <FolderMenu at={folderMenu} onSearch={() => parts.searchFolder!(folderMenu.folderId, folderMenu.dir)} onClose={() => setFolderMenu(null)} />
      )}
      <Separator />
      <div className="flex items-center justify-between gap-1 px-2 py-1">
        <span className="text-muted-foreground shrink-0 whitespace-nowrap px-1 text-[10px] tabular-nums">
          {fileCount} file{fileCount === 1 ? "" : "s"}
        </span>
        {parts && unread.size > 0 && (
          <button
            className="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent flex h-6 min-w-0 items-center gap-1.5 rounded-sm px-1.5 text-[10px] transition-colors"
            onClick={() => parts.markAllRead()}
            title={
              unread.size === 1
                ? "1 file changed since you last read it (it has a dot). Click to mark it as read."
                : `${unread.size} files changed since you last read them (they have a dot). Click to mark all as read.`
            }
          >
            <span className="bg-primary size-1.5 shrink-0 rounded-full" aria-hidden />
            <span className="truncate">{unread.size === 1 ? "Mark as read" : "Mark all as read"}</span>
          </button>
        )}
        <div className="flex items-center gap-0.5">
          {!isEmpty && (
            <button
              className="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent flex size-6 items-center justify-center rounded-sm transition-colors"
              onClick={() => setAllOpen(true)}
              title="Expand all sections and nested folders"
              aria-label="Expand all"
            >
              <ChevronsUpDown className="size-3.5" />
            </button>
          )}
          {!isEmpty && (
            <button
              className="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent flex size-6 items-center justify-center rounded-sm transition-colors"
              onClick={() => setAllOpen(false)}
              title="Collapse all sections and nested folders"
              aria-label="Collapse all"
            >
              <ChevronsDownUp className="size-3.5" />
            </button>
          )}
          {!isEmpty && !caps.managedLibrary && (
            <button
              className="text-muted-foreground hover:text-destructive hover:bg-destructive/10 flex size-6 items-center justify-center rounded-sm transition-colors"
              onClick={() => {
                if (
                  confirm(
                    "Clear everything from the library?\n\nAll files, folders, tags, stars, and root-path assignments will be removed. Files on disk are not touched."
                  )
                )
                  clearAll();
              }}
              title="Clear all entries from the library"
              aria-label="Clear all"
            >
              <Trash2 className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}

/** Opens or closes every section and nested folder. */
export function setAllOpen(open: boolean): void {
  const { sections, collapsed } = allOpenState(open);
  useLibrary.getState().setSidebarCollapseState(sections, collapsed);
}

/** Section and folder state with every section and folder open, or closed. */
export function allOpenState(open: boolean): { sections: Record<string, boolean>; collapsed: Record<string, boolean> } {
  const s = useLibrary.getState();
  const files = Object.values(s.files);
  const sections = { ...s.sidebarSections };
  if (files.some((f) => f.starred)) sections["starred"] = open;
  if (s.recentIds.length) sections["recent"] = open;
  for (const id of Object.keys(s.folders)) sections[`folder:${id}`] = open;
  if (files.some((f) => !f.folderId)) sections["orphans"] = open;

  const collapsed = { ...s.sidebarTreeCollapsed };
  for (const f of files) {
    if (!f.folderId || f.missing) continue;
    for (let at = f.path.indexOf("/"); at !== -1; at = f.path.indexOf("/", at + 1)) {
      collapsed[f.path.slice(0, at)] = !open;
    }
  }
  return { sections, collapsed };
}

export function removeFolderAfterAsking(folderId: string, name: string): void {
  const { files, removeFolder } = useLibrary.getState();
  const { text, removeFolder: hostRemoveFolder } = getHost();
  const count = Object.values(files).filter((f) => f.folderId === folderId && !f.missing).length;
  if (
    confirm(
      `Remove folder "${name}" from the ${text.library}?\n\n${count} file${count === 1 ? "" : "s"} will be removed. ${text.folderRemoval?.(folderId) ?? "The files on disk are not touched."}`
    )
  )
    void (hostRemoveFolder ?? removeFolder)(folderId);
}

function RescanButton({
  onRescan,
  label,
}: {
  onRescan: () => void | Promise<void>;
  label: string;
}) {
  const [spinning, setSpinning] = useState(false);
  const onClick = async (e: React.MouseEvent) => {
    e.stopPropagation();
    setSpinning(true);
    try {
      await onRescan();
    } finally {
      // Keep the spin on for a beat so the click is visible even when
      // the rescan is effectively instant.
      setTimeout(() => setSpinning(false), 350);
    }
  };
  return (
    <button
      className="hover:text-sidebar-foreground text-muted-foreground opacity-0 transition-opacity group-hover/section:opacity-100 data-[spinning=true]:opacity-100"
      data-spinning={spinning}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <RotateCw
        className={cn(
          "size-3 transition-transform",
          spinning && "animate-spin",
        )}
      />
    </button>
  );
}

function Section({
  title,
  badge,
  defaultOpen = true,
  open: controlledOpen,
  onOpenChange,
  onRemove,
  removeLabel,
  onRescan,
  rescanLabel,
  onRename,
  renameInitial,
  onSearch,
  searchLabel,
  onContextMenu,
  onToggleExtras,
  extrasOpen,
  extrasLabel,
  folderId,
  headerDrop,
  dropping,
  children,
}: {
  title: string;
  badge?: string;
  defaultOpen?: boolean;
  /** Controlled open state. When set, `onOpenChange` is required. */
  open?: boolean;
  onOpenChange?: (v: boolean) => void;
  onRemove?: () => void;
  removeLabel?: string;
  /** Optional "rescan" action; renders a refresh icon in the header. */
  onRescan?: () => void | Promise<void>;
  rescanLabel?: string;
  /** Optional rename callback. When set, renders a pencil icon that
   *  swaps the title for an inline input. Called with the new label
   *  (empty string clears the override → falls back to default). */
  onRename?: (next: string) => void | Promise<void>;
  /** Initial value for the rename input. Defaults to `title`. */
  renameInitial?: string;
  /** Optional "search inside this section" callback. Renders a magnifying
   *  glass in the header (hover-revealed) — opens the search palette
   *  pre-scoped to the section's contents. */
  onSearch?: () => void;
  searchLabel?: string;
  /** Right-click on the header. */
  onContextMenu?: (e: React.MouseEvent) => void;
  /** Optional toggle for a section's collapsible "tools" strip (root-path
   *  setter + quick filter). Renders a sliders icon; `extrasOpen` drives
   *  its active styling so the user sees whether the strip is showing. */
  onToggleExtras?: () => void;
  extrasOpen?: boolean;
  extrasLabel?: string;
  /** The project folder the section shows. */
  folderId?: string;
  /** Files dragged onto the header land in the folder's top level. */
  headerDrop?: Pick<React.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDrop">;
  /** Something dragged is over the header. */
  dropping?: boolean;
  children: React.ReactNode;
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const open = controlledOpen ?? uncontrolledOpen;
  const toggle = () => {
    if (onOpenChange) onOpenChange(!open);
    else setUncontrolledOpen((v) => !v);
  };
  const startEdit = () => {
    setDraft(renameInitial ?? title);
    setEditing(true);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };
  const commitEdit = async () => {
    setEditing(false);
    if (!onRename) return;
    const next = draft.trim();
    // Only persist when changed (allow empty string → reset).
    if (next !== (renameInitial ?? title).trim()) {
      await onRename(next);
    }
  };
  return (
    <div className="group/section mb-1 w-full min-w-0" data-folder-section={folderId}>
      <div
        className={cn(
          "hover:text-sidebar-foreground text-muted-foreground flex w-full min-w-0 items-center gap-1 rounded-sm px-2 py-1 text-[12px] font-semibold uppercase tracking-wider",
          dropping && "bg-primary/10 ring-primary ring-1 ring-inset",
        )}
        onContextMenu={onContextMenu}
        {...headerDrop}
      >
        {editing ? (
          <>
            <ChevronRight
              className={cn(
                "size-3 shrink-0",
                open && "rotate-90"
              )}
              aria-hidden
            />
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void commitEdit();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  setEditing(false);
                }
              }}
              onBlur={() => void commitEdit()}
              placeholder={renameInitial ?? title}
              className="bg-background text-foreground border-input focus:ring-ring flex-1 min-w-0 rounded-sm border px-1.5 py-0.5 text-[12px] font-medium normal-case tracking-normal outline-none focus:ring-1"
            />
          </>
        ) : (
          <button
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            onClick={toggle}
            title={title}
          >
            <ChevronRight
              className={cn(
                "size-3 shrink-0 transition-transform duration-150",
                open && "rotate-90"
              )}
            />
            <span className="flex-1 truncate normal-case">{title}</span>
            {badge && (
              <Badge
                variant="secondary"
                className="h-4 px-1.5 text-[10px] font-medium"
              >
                {badge}
              </Badge>
            )}
          </button>
        )}
        {onSearch && !editing && (
          <button
            className="text-muted-foreground hover:text-sidebar-foreground opacity-0 transition-opacity group-hover/section:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              onSearch();
            }}
            aria-label={searchLabel ?? `Search inside ${title}`}
            title={searchLabel ?? `Search inside ${title}`}
          >
            <Search className="size-3" />
          </button>
        )}
        {onToggleExtras && !editing && (
          <button
            className={cn(
              "hover:text-sidebar-foreground transition-opacity",
              // Stay visible while active so it can be toggled back off;
              // otherwise fade in with the rest of the header controls.
              extrasOpen
                ? "text-sidebar-foreground opacity-100"
                : "text-muted-foreground opacity-0 group-hover/section:opacity-100"
            )}
            onClick={(e) => {
              e.stopPropagation();
              onToggleExtras();
            }}
            aria-label={extrasLabel ?? "Toggle root path and filter"}
            aria-pressed={extrasOpen}
            title={extrasLabel ?? "Toggle root path and filter"}
          >
            <SlidersHorizontal className="size-3" />
          </button>
        )}
        {onRename && !editing && (
          <button
            className="text-muted-foreground hover:text-sidebar-foreground opacity-0 transition-opacity group-hover/section:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              startEdit();
            }}
            aria-label={`Rename ${title}`}
            title="Rename folder (custom label, doesn't change the file on disk)"
          >
            <Pencil className="size-3" />
          </button>
        )}
        {onRescan && !editing && (
          <RescanButton
            onRescan={onRescan}
            label={rescanLabel ?? `Rescan ${title} for changes on disk`}
          />
        )}
        {onRemove && !editing && (
          <button
            className="hover:text-destructive opacity-0 transition-opacity group-hover/section:opacity-100"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            aria-label={removeLabel ?? `Remove ${title}`}
            title={removeLabel ?? `Remove ${title} from ${getHost().text.library}`}
          >
            <Trash2 className="size-3" />
          </button>
        )}
      </div>
      {open && !editing && (
        // `relative` anchors the section guide rail. The rail sits under the
        // header chevron (~14px) and runs the full height of the children, so
        // this section's direct rows visibly hang off the header above them.
        <div className="group/section-body relative mt-0.5 flex flex-col gap-px">
          <span
            aria-hidden
            className="bg-sidebar-border/60 group-hover/section-body:bg-sidebar-border pointer-events-none absolute inset-y-0 w-px"
            style={{ left: SECTION_RAIL_LEFT }}
          />
          {children}
        </div>
      )}
    </div>
  );
}

function WebRecentRow({
  recent,
  onOpen,
  onRemove,
}: {
  recent: WebRecent;
  onOpen: () => void;
  onRemove: () => void;
}) {
  let host = "";
  try {
    host = new URL(recent.url).host;
  } catch {
    /* malformed url — leave host empty */
  }
  return (
    <div
      className={cn(
        "group/row text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex min-h-7 min-w-0 w-full items-center gap-1.5 rounded-sm pr-1 transition-colors",
        TREE_ROW_TEXT
      )}
      title={recent.url}
    >
      <button
        type="button"
        onClick={onOpen}
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-2 text-left"
      >
        <Globe className="text-muted-foreground size-3.5 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="truncate">{recent.name}</div>
          {host && (
            <div className="text-muted-foreground truncate text-[11px]">
              {host}
            </div>
          )}
        </div>
      </button>
      <button
        type="button"
        onClick={onRemove}
        className="text-muted-foreground hover:text-destructive opacity-0 transition-opacity group-hover/row:opacity-100"
        title="Remove from web docs"
        aria-label="Remove"
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function FileRow({
  file,
  active,
  onClick,
  onDoubleClick,
  onRemove,
  depth = 0,
  subtitle,
  unread,
  onMenu,
}: {
  file: LibraryFile;
  active: boolean;
  onClick: (e: React.MouseEvent) => void;
  onDoubleClick?: () => void;
  onRemove?: () => void;
  depth?: number;
  /** Optional subtitle — shown below the name in filter mode. */
  subtitle?: string;
  /** Changed since it was last read: a dot after the name. */
  unread?: boolean;
  /** The host's right-click menu at a point, in place of this row's own. */
  onMenu?: (x: number, y: number) => void;
}) {
  const folder = useLibrary((s) =>
    file.folderId ? s.folders[file.folderId] : null
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const hostActions = getHost().fileActions;
  const unsaved = (getHost().editor?.useUnsaved ?? noUnsaved)().has(file.id);
  const fullTitle =
    file.path && file.path !== file.name
      ? `${file.name}\n${file.path}`
      : file.name;

  return (
    <div
      data-file-id={file.id}
      className={cn(
        "group/row text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex min-h-7 min-w-0 w-full items-center gap-1.5 rounded-sm pr-1 transition-colors",
        TREE_ROW_TEXT,
        active && "bg-sidebar-accent text-sidebar-accent-foreground font-medium"
      )}
      onContextMenu={(e) => {
        e.preventDefault();
        if (onMenu) onMenu(e.clientX, e.clientY);
        else setMenuOpen(true);
      }}
      title={fullTitle}
    >
      <button
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
        style={{ paddingLeft: rowPadLeft(depth) }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        title={fullTitle}
      >
        <FileText
          className={cn(
            "size-3.5 shrink-0",
            file.ext === "md" || file.ext === "mdx"
              ? "text-blue-400"
              : "text-muted-foreground"
          )}
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate" title={fullTitle}>
            {file.name}
          </span>
          {subtitle && (
            <span
              className="text-muted-foreground truncate text-[11px] leading-tight"
              title={subtitle}
            >
              {subtitle}
            </span>
          )}
        </div>
        {unsaved && (
          <span className="bg-foreground/70 size-2 shrink-0 rounded-full" title="Not saved" aria-label="Not saved" data-unsaved />
        )}
        {unread && (
          <span className="bg-primary size-1.5 shrink-0 rounded-full" title="Changed since you last read it" aria-label="Changed" />
        )}
        {file.starred && (
          <Star className="size-3 shrink-0 fill-yellow-400 text-yellow-400" />
        )}
      </button>
      {onMenu ? (
        <button
          type="button"
          className="hover:bg-accent hover:text-accent-foreground text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-sm opacity-0 transition-opacity focus-visible:opacity-100 group-hover/row:opacity-100"
          onClick={(e) => {
            e.stopPropagation();
            const box = e.currentTarget.getBoundingClientRect();
            onMenu(box.left, box.bottom);
          }}
          aria-label={`Actions for ${file.name}`}
          title="More actions (right-click for menu)"
        >
          <MoreHorizontal className="size-3.5" />
        </button>
      ) : (
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger
          className={cn(
            "hover:bg-accent hover:text-accent-foreground text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-sm transition-opacity",
            menuOpen
              ? "opacity-100"
              : "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
          )}
          onClick={(e) => e.stopPropagation()}
          aria-label={`Actions for ${file.name}`}
          title="More actions (right-click for menu)"
        >
          <MoreHorizontal className="size-3.5" />
        </PopoverTrigger>
        <PopoverContent className="w-60 p-1" align="end">
          <div className="text-foreground/90 px-2 py-0.5 text-[12px] font-medium">
            <div className="break-words">{file.name}</div>
            {file.path && file.path !== file.name && (
              <div
                className="text-muted-foreground mt-0.5 break-all text-[10.5px] font-normal"
                title={file.path}
              >
                {file.path}
              </div>
            )}
          </div>
          <Separator className={MENU_SEPARATOR} />
          <CopyRow
            label="Copy name"
            value={file.name}
            onClose={() => setMenuOpen(false)}
          />
          {file.path && file.path !== file.name && (
            <CopyRow
              label="Copy relative path"
              value={file.path}
              onClose={() => setMenuOpen(false)}
            />
          )}
          {(() => {
            const abs = resolveAbsolutePath(file, folder?.rootPath);
            if (!abs) return null;
            return (
              <CopyRow
                label="Copy full path"
                value={abs}
                onClose={() => setMenuOpen(false)}
              />
            );
          })()}
          {hostActions && (
            <>
              <Separator className={MENU_SEPARATOR} />
              <MenuRow
                icon={<FileCode2 className="size-3.5" />}
                onClick={() => {
                  setMenuOpen(false);
                  void hostActions.openInEditor(file);
                }}
              >
                Open in editor
              </MenuRow>
              <MenuRow
                icon={<FolderOpen className="size-3.5" />}
                onClick={() => {
                  setMenuOpen(false);
                  void hostActions.reveal(file);
                }}
              >
                Show in Finder
              </MenuRow>
            </>
          )}
          {onRemove && (
            <>
              <Separator className={MENU_SEPARATOR} />
              <button
                type="button"
                className={cn(MENU_ROW, "hover:bg-destructive/15 hover:text-destructive focus:bg-destructive/15 focus:text-destructive text-muted-foreground")}
                onClick={() => {
                  onRemove();
                  setMenuOpen(false);
                }}
              >
                <Trash2 className="size-3.5" />
                Remove from library
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>
      )}
    </div>
  );
}

function resolveAbsolutePath(
  file: LibraryFile,
  rootPath?: string
): string | null {
  if (file.sourceUrl?.startsWith("file://")) {
    try {
      return decodeURIComponent(new URL(file.sourceUrl).pathname);
    } catch {
      /* fall through */
    }
  }
  if (rootPath && file.path) {
    const trimmed = rootPath.replace(/\/+$/, "");
    return `${trimmed}/${file.path}`;
  }
  return null;
}

function MenuRow({
  icon,
  onClick,
  children,
}: {
  icon: React.ReactNode;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(MENU_ROW, MENU_ROW_ACTIVE)}
    >
      {icon}
      <span className="flex-1 truncate">{children}</span>
    </button>
  );
}

function CopyRow({
  label,
  value,
  onClose,
}: {
  label: string;
  value: string;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
        onClose();
      }, 700);
    } catch {
      onClose();
    }
  };
  return (
    <button
      type="button"
      onClick={copy}
      className={cn(MENU_ROW, MENU_ROW_ACTIVE)}
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-500" />
      ) : (
        <ClipboardCopy className="size-3.5" />
      )}
      <span className="flex-1 truncate">{copied ? "Copied" : label}</span>
    </button>
  );
}

/** Asks a folder's rows to scroll one line into view. `rev` makes each ask new. */
interface ScrollRequest {
  key: string;
  center: boolean;
  flash: boolean;
  rev: number;
}

const NO_UNREAD: ReadonlySet<string> = new Set();
const noUnread = () => NO_UNREAD;
const NO_DIRS: readonly string[] = [];
const NO_EMPTY_DIRS: Readonly<Record<string, readonly string[]>> = {};
const noDirs = () => NO_EMPTY_DIRS;
const notOn = () => false;
/** A closed folder opens when something dragged rests on it this long. */
const HOVER_OPEN_MS = 800;
/** The line of the name being typed, among a folder's lines. */
const NAMING_KEY = "\u0000naming";

/** A small icon button in the sidebar's top bar. */
function ToolbarButton({ label, pressed, onClick, children }: { label: string; pressed?: boolean; onClick(): void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        "hover:text-sidebar-foreground hover:bg-sidebar-accent flex size-6 shrink-0 items-center justify-center rounded-sm transition-colors",
        pressed ? "text-sidebar-foreground bg-sidebar-accent" : "text-muted-foreground",
      )}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      title={label}
    >
      {children}
    </button>
  );
}
const NOTHING_UNSAVED: ReadonlySet<string> = new Set();
const noUnsaved = (): ReadonlySet<string> => NOTHING_UNSAVED;

// Row heights the virtual list lays out with: a file row (FileRow) and a
// folder row. Each row sits in a box of this height, so the list knows where
// every row is without drawing it.
const FILE_ROW_HEIGHT = 28;
const FOLDER_ROW_HEIGHT = 24;
const lineHeight = (line: TreeLine) => (line.kind === "file" ? FILE_ROW_HEIGHT : FOLDER_ROW_HEIGHT);
// Rows drawn above and below the visible part, so fast scrolling shows no gap.
const OVERSCAN_PX = 400;

/** The path of the folder `depth` levels down in `path`. */
function folderAt(path: string, depth: number): string {
  let at = -1;
  for (let i = 0; i <= depth; i++) at = path.indexOf("/", at + 1);
  return at === -1 ? path : path.slice(0, at);
}

/**
 * One folder's tree as a list of lines, drawing only the rows in or near the
 * visible part of the sidebar, so 5,000 files scroll like 50.
 */
const FolderRows = memo(function FolderRows({
  folderId,
  ops,
  lines: drawn,
  files,
  activeId,
  cursor,
  unread,
  collapsed,
  scrollTo,
  onToggle,
  onOpen,
  onRemove,
  onSearchFolder,
  onFolderMenu,
  onFileMenu,
  onRowClick,
  drag,
  onNamed,
}: {
  folderId: string;
  /** The host's file actions; without them the rows only read. */
  ops?: TreeFiles;
  lines: TreeLine[];
  files: Record<string, LibraryFile>;
  activeId: string | null;
  cursor: string | null;
  unread: ReadonlySet<string>;
  collapsed: Record<string, boolean>;
  scrollTo: ScrollRequest | null;
  onToggle: (line: TreeLine) => void;
  onOpen: (id: string, how: "preview" | "keep") => void;
  onRemove?: (id: string) => void;
  /** Where the host searches in a folder: a hover button and a right-click menu on each folder. */
  onSearchFolder?: (line: TreeLine) => void;
  onFolderMenu?: (line: TreeLine, x: number, y: number) => void;
  onFileMenu?: (line: TreeLine, x: number, y: number) => void;
  /** True when the click selected rows and nothing else should happen. */
  onRowClick?: (line: TreeLine, e: React.MouseEvent) => boolean;
  drag?: {
    start(line: TreeLine, e: React.DragEvent): void;
    over(line: TreeLine, e: React.DragEvent): void;
    drop(line: TreeLine, e: React.DragEvent): void;
    end(): void;
  };
  /** A name typed in the tree was made or given up. */
  onNamed?: () => void;
}) {
  const selected = useTree((s) => s.selected);
  const dropOn = useTree((s) => s.dropOn);
  const naming = useTree((s) => s.naming);
  const cut = (ops?.useCut ?? noUnread)();

  // Where the name being typed shows: in place of the renamed row, or first
  // in the folder it goes into.
  let spot: { index: number; replace: boolean; depth: number } | null = null;
  if (ops && naming?.kind === "rename" && naming.target.folderId === folderId) {
    const { target } = naming;
    const index = drawn.findIndex((l) => l.kind === target.kind && l.path === target.path);
    if (index !== -1) spot = { index, replace: true, depth: drawn[index]!.depth };
  } else if (ops && naming && naming.kind !== "rename" && naming.at.folderId === folderId) {
    const { dir } = naming.at;
    const index = dir ? drawn.findIndex((l) => l.kind === "folder" && l.path === dir) : -1;
    spot = index === -1 ? { index: 0, replace: false, depth: 0 } : { index: index + 1, replace: false, depth: drawn[index]!.depth + 1 };
  }
  const spotIndex = spot?.index ?? -1;
  const spotReplace = spot?.replace ?? false;
  const spotDepth = spot?.depth ?? 0;
  const lines = useMemo(() => {
    if (spotIndex === -1) return drawn;
    const list = drawn.slice();
    list.splice(spotIndex, spotReplace ? 1 : 0, { key: NAMING_KEY, kind: "file", name: "", path: "", depth: spotDepth });
    return list;
  }, [drawn, spotIndex, spotReplace, spotDepth]);

  const boxRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, bottom: 800 });
  const [hovered, setHovered] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const handled = useRef(0);

  const tops = useMemo(() => {
    const list = new Array<number>(lines.length + 1);
    list[0] = 0;
    for (let i = 0; i < lines.length; i++) list[i + 1] = list[i]! + lineHeight(lines[i]!);
    return list;
  }, [lines]);

  // The visible part of the list, in the list's own pixels.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const viewport = box?.closest<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (!box || !viewport) return;
    const measure = () => {
      const top = viewport.getBoundingClientRect().top - box.getBoundingClientRect().top;
      const next = { top: top - OVERSCAN_PX, bottom: top + viewport.clientHeight + OVERSCAN_PX };
      setView((v) => (Math.abs(v.top - next.top) < 1 && Math.abs(v.bottom - next.bottom) < 1 ? v : next));
    };
    measure();
    viewport.addEventListener("scroll", measure, { passive: true });
    const resized = new ResizeObserver(measure);
    resized.observe(viewport);
    if (viewport.firstElementChild) resized.observe(viewport.firstElementChild);
    return () => {
      viewport.removeEventListener("scroll", measure);
      resized.disconnect();
    };
  }, []);

  // Scrolls to the asked line once it is in this folder's lines (after its
  // parent folders were opened).
  useEffect(() => {
    if (!scrollTo || handled.current === scrollTo.rev) return;
    const index = lines.findIndex((l) => l.key === scrollTo.key);
    const box = boxRef.current;
    const viewport = box?.closest<HTMLElement>("[data-slot=scroll-area-viewport]");
    if (index === -1 || !box || !viewport) return;
    handled.current = scrollTo.rev;
    const rowTop = box.getBoundingClientRect().top - viewport.getBoundingClientRect().top + viewport.scrollTop + tops[index]!;
    const height = lineHeight(lines[index]!);
    if (scrollTo.center) viewport.scrollTo({ top: rowTop - (viewport.clientHeight - height) / 2, behavior: "smooth" });
    else if (rowTop < viewport.scrollTop) viewport.scrollTop = rowTop;
    else if (rowTop + height > viewport.scrollTop + viewport.clientHeight) viewport.scrollTop = rowTop + height - viewport.clientHeight;
    if (scrollTo.flash) {
      setFlash(scrollTo.key);
      const timer = setTimeout(() => setFlash(null), 1200);
      return () => clearTimeout(timer);
    }
  }, [scrollTo, lines, tops]);

  // First and last line in view, by binary search on the row tops.
  let first = 0;
  for (let high = lines.length; first < high; ) {
    const mid = (first + high) >> 1;
    if (tops[mid + 1]! <= view.top) first = mid + 1;
    else high = mid;
  }
  let last = first;
  while (last < lines.length && tops[last]! < view.bottom) last++;

  const rows = [];
  for (let i = first; i < last; i++) {
    const line = lines[i]!;
    if (line.key === NAMING_KEY && ops) {
      rows.push(
        <div key={line.key} className="absolute inset-x-0 z-10 flex items-center" style={{ top: tops[i], height: lineHeight(line) }}>
          <NameField files={ops} padLeft={rowPadLeft(line.depth)} onDone={() => onNamed?.()} />
        </div>
      );
      continue;
    }
    const file = line.id ? files[line.id] : undefined;
    const picked = ops !== undefined && selected.has(line.key);
    rows.push(
      <div
        key={line.key}
        className={cn(
          "absolute inset-x-0",
          flash === line.key && "fv-row-flash",
          picked && "bg-sidebar-accent/70 rounded-sm",
          cut.has(line.key) && "opacity-50",
          dropOn === line.key && line.kind === "folder" && "bg-primary/10 ring-primary rounded-sm ring-1 ring-inset",
          cursor === line.key && "ring-ring rounded-sm ring-1 ring-inset"
        )}
        style={{ top: tops[i], height: lineHeight(line) }}
        data-tree-line={line.key}
        data-selected={picked || undefined}
        onMouseEnter={() => setHovered(line.path)}
        draggable={drag ? true : undefined}
        onDragStart={drag && ((e) => drag.start(line, e))}
        onDragOver={drag && ((e) => drag.over(line, e))}
        onDrop={drag && ((e) => drag.drop(line, e))}
        onDragEnd={drag?.end}
      >
        {Array.from({ length: line.depth }, (_, k) => (
          // Guide rails under each parent folder's chevron; hovering inside
          // a folder brightens its rail and its parents' rails.
          <span
            key={k}
            aria-hidden
            className={cn(
              "pointer-events-none absolute inset-y-0 w-px",
              hovered?.startsWith(`${folderAt(line.path, k)}/`) ? "bg-sidebar-border" : "bg-sidebar-border/70"
            )}
            style={{ left: treeRailLeft(k) }}
          />
        ))}
        {file ? (
          <FileRow
            file={file}
            active={file.id === activeId}
            unread={unread.has(file.id)}
            onMenu={onFileMenu && ((x, y) => onFileMenu(line, x, y))}
            onClick={(e) => {
              if (!onRowClick?.(line, e)) onOpen(file.id, "preview");
            }}
            onDoubleClick={() => onOpen(file.id, "keep")}
            onRemove={onRemove ? () => onRemove(file.id) : undefined}
            depth={line.depth}
          />
        ) : onSearchFolder || onFolderMenu ? (
          <div
            className="group/dir text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex min-h-6 w-full items-center rounded-sm pr-1 transition-colors"
            data-folder-row={line.path}
            onContextMenu={(e) => {
              e.preventDefault();
              onFolderMenu?.(line, e.clientX, e.clientY);
            }}
          >
            <button
              className={cn("flex min-w-0 flex-1 items-center gap-1.5 py-1 pr-1 text-left", TREE_ROW_TEXT)}
              style={{ paddingLeft: rowPadLeft(line.depth) }}
              onClick={(e) => {
                if (!onRowClick?.(line, e)) onToggle(line);
              }}
              title={line.path}
              aria-expanded={!collapsed[line.path]}
            >
              <ChevronRight className={cn("size-3 shrink-0 transition-transform duration-150", !collapsed[line.path] && "rotate-90")} />
              <span className="truncate font-medium">{line.name}</span>
            </button>
            {onSearchFolder && <button
              className="text-muted-foreground hover:bg-accent hover:text-accent-foreground flex size-5 shrink-0 items-center justify-center rounded-sm opacity-0 transition-opacity focus-visible:opacity-100 group-hover/dir:opacity-100"
              onClick={() => onSearchFolder(line)}
              aria-label={`Search in ${line.path}`}
              title="Search in this folder (⇧⌥F)"
            >
              <Search className="size-3" />
            </button>}
          </div>
        ) : (
          <button
            className={cn(
              "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex min-h-6 w-full items-center gap-1.5 rounded-sm py-1 pr-2 text-left transition-colors",
              TREE_ROW_TEXT
            )}
            style={{ paddingLeft: rowPadLeft(line.depth) }}
            onClick={() => onToggle(line)}
            title={line.path}
            aria-expanded={!collapsed[line.path]}
          >
            <ChevronRight className={cn("size-3 shrink-0 transition-transform duration-150", !collapsed[line.path] && "rotate-90")} />
            <span className="truncate font-medium">{line.name}</span>
          </button>
        )}
      </div>
    );
  }
  return (
    <div ref={boxRef} className="relative" style={{ height: tops[lines.length] }} onMouseLeave={() => setHovered(null)}>
      {rows}
    </div>
  );
});

function FolderQuickFilter({
  folderId,
  value,
  onChange,
  total,
}: {
  folderId: string;
  value: string;
  onChange: (v: string) => void;
  total: number;
}) {
  // Nothing to filter against — skip rendering the input entirely.
  if (total <= 1) return null;
  return (
    <div className="relative mx-2 mb-1">
      <Search className="text-muted-foreground pointer-events-none absolute left-1.5 top-1/2 size-3 -translate-y-1/2" />
      <input
        data-folder-filter={folderId}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") onChange("");
        }}
        placeholder={`Filter ${total} file${total === 1 ? "" : "s"}…`}
        className={cn(
          "bg-background placeholder:text-muted-foreground/60 focus-visible:border-ring h-6 w-full rounded-sm border pl-6 pr-6 text-[12px] outline-none"
        )}
      />
      {value && (
        <button
          className="hover:text-foreground text-muted-foreground absolute right-1 top-1/2 -translate-y-1/2 rounded-sm p-0.5"
          onClick={() => onChange("")}
          aria-label="Clear filter"
          title="Clear filter"
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

/**
 * Render the directory portion of a file's relative path (everything before
 * the last slash). Used as a subtitle when showing flat filter results so
 * the user can distinguish two files with the same name in different dirs.
 */
function pathContext(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.slice(0, idx) : "";
}

/**
 * Last segment of a folder's parent dir, used to disambiguate two
 * folders that share the same `name` (e.g. multiple `docs` from
 * different repos). `/home/alice/.../filemark/docs` → `filemark`.
 * Returns null if there's no rootPath to derive from — caller falls
 * back to a short folder id.
 */
function parentDirOf(rootPath: string | undefined): string | null {
  if (!rootPath) return null;
  const segs = rootPath.replace(/\/+$/, "").split("/").filter(Boolean);
  if (segs.length < 2) return null;
  return segs[segs.length - 2];
}

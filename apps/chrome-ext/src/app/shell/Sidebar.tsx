import { useMemo, useRef, useState, useEffect } from "react";
import {
  Check,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCopy,
  FileCode2,
  FileText,
  FolderOpen,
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
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { FolderRootPath } from "./FolderRootPath";
import { cn } from "@/lib/utils";

type TreeNode =
  | { kind: "folder"; name: string; path: string; children: TreeNode[] }
  | { kind: "file"; file: LibraryFile };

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

export function Sidebar() {
  const files = useLibrary((s) => s.files);
  const folders = useLibrary((s) => s.folders);
  const activeId = useLibrary((s) => s.activeFileId);
  const setActive = useLibrary((s) => s.setActive);
  const recent = useLibrary((s) => s.recentIds);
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
    () => Object.values(files).filter((f) => !f.missing).length,
    [files]
  );

  const foldersFirst = useSettings((s) => s.settings.sidebar.foldersFirst);

  const folderTrees = useMemo(() => {
    return Object.values(folders).map((folder) => {
      const folderFiles = Object.values(files).filter(
        (f) => f.folderId === folder.id && !f.missing
      );
      return {
        folder,
        tree: buildTree(folderFiles, foldersFirst),
        count: folderFiles.length,
      };
    });
  }, [folders, files, foldersFirst]);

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
  useEffect(() => {
    if (revealRequest === 0) return;
    if (!activeId) return;
    const id = activeId;
    requestAnimationFrame(() => {
      const row = document.querySelector(
        `[data-file-id="${CSS.escape(id)}"]`
      ) as HTMLElement | null;
      if (!row) return;
      row.scrollIntoView({ block: "center", behavior: "smooth" });
      row.classList.add("fv-row-flash");
      setTimeout(() => row.classList.remove("fv-row-flash"), 1200);
    });
  }, [revealRequest, activeId]);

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
      className="bg-sidebar text-sidebar-foreground flex h-full shrink-0 flex-col overflow-hidden"
      style={{ width: sidebarWidth, minWidth: SIDEBAR_MIN_WIDTH, maxWidth: SIDEBAR_MAX_WIDTH }}
    >
      <ScrollArea className="min-h-0 w-full min-w-0 flex-1">
        <div
          className="flex w-full min-w-0 flex-col gap-0.5 py-2"
          style={{ maxWidth: sidebarWidth }}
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
              onSearch={() => requestScopedSearch(folder.id)}
              searchLabel={`Search inside ${displayName}`}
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
                  return tree.map((node, i) => (
                    <TreeRow
                      key={i}
                      node={node}
                      depth={0}
                      activeId={activeId}
                      collapsed={collapsed}
                      onToggle={(p) => setTreeCollapsed(p, !collapsed[p])}
                      onClick={(id) => setActive(id)}
                      onRemove={onRemoveFile}
                    />
                  ));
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
      <Separator />
      <div className="flex items-center justify-between gap-1 px-2 py-1">
        <span className="text-muted-foreground px-1 text-[10px] tabular-nums">
          {fileCount} file{fileCount === 1 ? "" : "s"}
        </span>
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
  s.setSidebarCollapseState(sections, collapsed);
}

export function removeFolderAfterAsking(folderId: string, name: string): void {
  const { files, removeFolder } = useLibrary.getState();
  const { text, removeFolder: hostRemoveFolder } = getHost();
  const count = Object.values(files).filter((f) => f.folderId === folderId && !f.missing).length;
  if (
    confirm(
      `Remove folder "${name}" from the ${text.library}?\n\n${count} file${count === 1 ? "" : "s"} will be removed. The files on disk are not touched.`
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
  onToggleExtras,
  extrasOpen,
  extrasLabel,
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
  /** Optional toggle for a section's collapsible "tools" strip (root-path
   *  setter + quick filter). Renders a sliders icon; `extrasOpen` drives
   *  its active styling so the user sees whether the strip is showing. */
  onToggleExtras?: () => void;
  extrasOpen?: boolean;
  extrasLabel?: string;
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
    <div className="group/section mb-1 w-full min-w-0">
      <div className="hover:text-sidebar-foreground text-muted-foreground flex w-full min-w-0 items-center gap-1 px-2 py-1 text-[12px] font-semibold uppercase tracking-wider">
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
  onRemove,
  depth = 0,
  subtitle,
}: {
  file: LibraryFile;
  active: boolean;
  onClick: () => void;
  onRemove?: () => void;
  depth?: number;
  /** Optional subtitle — shown below the name in filter mode. */
  subtitle?: string;
}) {
  const folder = useLibrary((s) =>
    file.folderId ? s.folders[file.folderId] : null
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const hostActions = getHost().fileActions;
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
        setMenuOpen(true);
      }}
      title={fullTitle}
    >
      <button
        className="flex min-w-0 flex-1 items-center gap-1.5 py-1 text-left"
        style={{ paddingLeft: rowPadLeft(depth) }}
        onClick={onClick}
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
        {file.starred && (
          <Star className="size-3 shrink-0 fill-yellow-400 text-yellow-400" />
        )}
      </button>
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
          <div className="text-foreground/90 px-2 py-1.5 text-[12px] font-medium">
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
          <Separator className="my-1" />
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
              <Separator className="my-1" />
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
              <Separator className="my-1" />
              <button
                type="button"
                className="hover:bg-destructive/15 hover:text-destructive text-muted-foreground flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] outline-none transition-colors"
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
      className="hover:bg-accent hover:text-accent-foreground flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] outline-none transition-colors"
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
      className="hover:bg-accent hover:text-accent-foreground flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-[12px] outline-none transition-colors"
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

function TreeRow({
  node,
  depth,
  activeId,
  collapsed,
  onToggle,
  onClick,
  onRemove,
}: {
  node: TreeNode;
  depth: number;
  activeId: string | null;
  collapsed: Record<string, boolean>;
  onToggle: (path: string) => void;
  onClick: (id: string) => void;
  onRemove?: (id: string) => void;
}) {
  if (node.kind === "file") {
    return (
      <FileRow
        file={node.file}
        active={node.file.id === activeId}
        onClick={() => onClick(node.file.id)}
        onRemove={onRemove ? () => onRemove(node.file.id) : undefined}
        depth={depth}
      />
    );
  }
  const isClosed = collapsed[node.path];
  return (
    <div>
      <button
        className={cn(
          "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground flex min-h-6 w-full items-center gap-1.5 rounded-sm py-1 pr-2 text-left transition-colors",
          TREE_ROW_TEXT
        )}
        style={{ paddingLeft: rowPadLeft(depth) }}
        onClick={() => onToggle(node.path)}
        title={node.path}
      >
        <ChevronRight
          className={cn(
            "size-3 shrink-0 transition-transform duration-150",
            !isClosed && "rotate-90"
          )}
        />
        <span className="truncate font-medium">{node.name}</span>
      </button>
      {!isClosed && (
        // Guide rail: a thin vertical line under this folder's chevron so its
        // descendants read as a connected group. Hovering the group brightens
        // the rail. `relative` anchors the absolutely-positioned rail.
        <div className="group/tree relative">
          <span
            aria-hidden
            className="bg-sidebar-border/70 group-hover/tree:bg-sidebar-border pointer-events-none absolute inset-y-0 w-px"
            style={{ left: treeRailLeft(depth) }}
          />
          {node.children.map((c, i) => (
            <TreeRow
              key={i}
              node={c}
              depth={depth + 1}
              activeId={activeId}
              collapsed={collapsed}
              onToggle={onToggle}
              onClick={onClick}
              onRemove={onRemove}
            />
          ))}
        </div>
      )}
    </div>
  );
}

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

function buildTree(files: LibraryFile[], foldersFirst: boolean): TreeNode[] {
  const root: TreeNode[] = [];
  const folderMap = new Map<string, TreeNode & { kind: "folder" }>();

  for (const f of files.sort((a, b) => a.path.localeCompare(b.path))) {
    const parts = f.path.split("/");
    if (parts.length === 1) {
      root.push({ kind: "file", file: f });
      continue;
    }
    let parentList = root;
    let accPath = "";
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      accPath = accPath ? `${accPath}/${name}` : name;
      let folder = folderMap.get(accPath);
      if (!folder) {
        folder = { kind: "folder", name, path: accPath, children: [] };
        folderMap.set(accPath, folder);
        parentList.push(folder);
      }
      parentList = folder.children;
    }
    parentList.push({ kind: "file", file: f });
  }
  sortNodes(root, foldersFirst);
  return root;
}

/** Display name for sorting — folder name, or a file's basename. */
function nodeName(n: TreeNode): string {
  return n.kind === "folder" ? n.name : n.file.name;
}

/**
 * Sort each level of the tree in place, recursing into folders. With
 * `foldersFirst` (the macOS Finder default) all folders sort ahead of all
 * files; otherwise folders + files interleave, sorted by name. Within each
 * group it's a case-insensitive, numeric-aware name compare.
 */
function sortNodes(nodes: TreeNode[], foldersFirst: boolean): void {
  nodes.sort((a, b) => {
    if (foldersFirst && a.kind !== b.kind) {
      return a.kind === "folder" ? -1 : 1;
    }
    return nodeName(a).localeCompare(nodeName(b), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  });
  for (const n of nodes) {
    if (n.kind === "folder") sortNodes(n.children, foldersFirst);
  }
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

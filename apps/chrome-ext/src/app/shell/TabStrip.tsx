import { useMemo, useRef, useEffect, useState, type ComponentType } from "react";
import { FileText, Pin, X } from "lucide-react";
import { useLibrary, type LibraryFile } from "../store";
import { getHost, type TabSource } from "../host";
import { cn } from "@/lib/utils";
import { endTabDrag, startTabDrag, useTabDrag } from "./tabDrag";

const BAR = "bg-muted/40 h-8 shrink-0 border-b";
const SCROLLS =
  "flex items-stretch overflow-x-auto overflow-y-hidden scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden";
const noKeep = () => false;
const noMarks = () => NO_MARKS;
const noSplit = () => null;
const NOTHING_UNSAVED: ReadonlySet<string> = new Set();
const noUnsaved = () => NOTHING_UNSAVED;
const NO_MARKS = { pinned: [] as readonly string[], preview: null };

/** A tab: a file, or a page of the host such as Settings. */
type TabItem = Pick<LibraryFile, "id" | "name" | "ext" | "path" | "folderId"> & {
  Icon?: ComponentType<{ className?: string }>;
};

function pageItem(id: string): TabItem | undefined {
  const page = getHost().pages?.tabOf(id);
  return page ? { id, name: page.name, ext: "", path: page.title ?? page.name, folderId: null, Icon: page.Icon } : undefined;
}

/** A pinned tab is narrow: its name without .md, cut in the middle to about
 *  ten characters, so "notes-01" and "notes-02" still differ. The full path is
 *  on hover. */
function pinnedName(name: string): string {
  const base = name.replace(/\.mdx?$/i, "");
  return base.length <= 10 ? base : `${base.slice(0, 4)}…${base.slice(-5)}`;
}

/** The directory of a path, shown after a name that two tabs share. */
const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/**
 * VS Code-style tab strip across the top of the viewer. Each open file is
 * a tab; the active tab is highlighted. Middle-click or the × button closes
 * a tab. Tabs auto-scroll to keep the active one in view. Tabs are
 * draggable — drop one onto another to reorder, or onto the other side's
 * strip to move it there.
 *
 * With `pane` it shows those tabs instead: the side of side by side that is
 * not active. Its marked tab is dimmed and it has no group button; its menu
 * and tab list make that side active first.
 */
export function TabStrip({ pane }: { pane?: TabSource } = {}) {
  const files = useLibrary((s) => s.files);
  const folders = useLibrary((s) => s.folders);
  const ownTabs = useLibrary((s) => s.openTabs);
  const ownActive = useLibrary((s) => s.activeFileId);
  const ownSetActive = useLibrary((s) => s.setActive);
  const ownClose = useLibrary((s) => s.closeTab);
  const reorderTabs = useLibrary((s) => s.reorderTabs);
  // The host's parts, if any. The host never changes while the page runs.
  const bar = getHost().tabBar;
  const keepEmpty = (bar?.useKeepEmpty ?? noKeep)();
  const ownMarks = (bar?.useMarks ?? noMarks)();
  const openTabs = pane?.tabs ?? ownTabs;
  const activeId = pane ? pane.active : ownActive;
  const marks = pane?.marks ?? ownMarks;
  const setActive = pane?.activate ?? ownSetActive;
  const closeTab = pane?.close ?? ownClose;
  const keep = pane?.keep ?? bar?.keep;
  // The side this strip is on while it is not the active one.
  const splitView = (getHost().split?.useSplit ?? noSplit)();
  const unsaved = (getHost().editor?.useUnsaved ?? noUnsaved)();
  const paneSide = pane && splitView ? (splitView.side === "left" ? "right" : "left") : null;
  const takeSide = paneSide ? () => getHost().split?.focus(paneSide) : undefined;
  // Where a file is, after a name two tabs share: its directory, or the
  // folder's name for a file at the top of its folder.
  const whereOf = (f: { path: string; folderId: string | null }): string =>
    dirOf(f.path) || (f.folderId ? (folders[f.folderId]?.name ?? "") : "");
  const [overflow, setOverflow] = useState(false);
  const [menu, setMenu] = useState<{ fileId: string; x: number; y: number } | null>(null);

  const items = useMemo(
    () =>
      openTabs
        .map((id): TabItem | undefined => files[id] ?? pageItem(id))
        .filter((f): f is TabItem => !!f),
    [openTabs, files]
  );

  const stripRef = useRef<HTMLDivElement>(null);
  // { id, side } — which tab is currently a drop target and on which
  // edge the insertion line should render. Cleared on dragend / drop.
  const [dropTarget, setDropTarget] = useState<{ id: string; side: "before" | "after" } | null>(
    null
  );
  // A tab dragged from the other side's strip lands here.
  const across = useTabDrag((s) => s.id !== null && s.fromPane !== !!pane);
  const dropAcross = (place: { id: string; after: boolean } | undefined) => {
    const { id, fromPane } = useTabDrag.getState();
    endTabDrag();
    setDropTarget(null);
    if (id) getHost().split?.moveTab(id, !fromPane, place);
  };

  // Names that two tabs share get their directory too (the host's tab bar only).
  const shared = useMemo(() => {
    if (!bar) return new Set<string>();
    const seen = new Map<string, number>();
    for (const f of items) seen.set(f.name, (seen.get(f.name) ?? 0) + 1);
    return new Set([...seen].flatMap(([name, n]) => (n > 1 ? [name] : [])));
  }, [items, bar]);

  // Whether every tab fits, for the host's list of all tabs.
  useEffect(() => {
    const el = stripRef.current;
    if (!el || !bar) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    // The observer reports once by itself after layout; reading scrollWidth
    // here would lay out the new document in the middle of the commit.
    const observer = new ResizeObserver(check);
    observer.observe(el);
    return () => observer.disconnect();
  }, [items, bar]);

  // Keep the active tab in view when it changes, also when its tab is drawn
  // after it became active (a file opened from outside), and when the strip
  // gets narrower or wider (the window or a side was resized).
  useEffect(() => {
    const strip = stripRef.current;
    if (!strip || !activeId) return;
    const el = strip.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeId)}"]`);
    if (!el) return;
    // The observer reports once by itself after layout, for the same reason
    // as above, and again on every resize.
    const observer = new ResizeObserver(() => el.scrollIntoView({ block: "nearest", inline: "nearest" }));
    observer.observe(strip);
    return () => observer.disconnect();
  }, [activeId, items]);

  if (items.length === 0 && !keepEmpty) return null;

  const list = (
    <div
      ref={stripRef}
      className={cn(SCROLLS, bar ? "min-w-0 flex-1" : BAR)}
      role="tablist"
      // A tab from the other side dropped past the last tab goes to the end.
      onDragOver={(e) => {
        if (!across || (e.target as Element).closest("[role=tab]")) return;
        e.preventDefault();
        const last = items.at(-1);
        if (last && (dropTarget?.id !== last.id || dropTarget.side !== "after")) setDropTarget({ id: last.id, side: "after" });
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
      }}
      onDrop={(e) => {
        if (!across || (e.target as Element).closest("[role=tab]")) return;
        e.preventDefault();
        dropAcross(undefined);
      }}
      onWheel={(e) => {
        // Translate vertical wheel to horizontal scroll so mouse-wheel
        // users can navigate the tab strip without holding Shift. Mac
        // trackpads send native horizontal deltaX which we leave alone.
        if (e.deltaY === 0) return;
        if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
        e.currentTarget.scrollLeft += e.deltaY;
      }}
    >
      {items.map((f) => {
        const isActive = f.id === activeId;
        const isDropTarget = dropTarget?.id === f.id;
        const pinned = marks.pinned.includes(f.id);
        const preview = marks.preview === f.id;
        return (
          <div
            key={f.id}
            data-tab-id={f.id}
            role="tab"
            aria-selected={isActive}
            draggable
            onDragStart={(e) => {
              startTabDrag(f.id, !!pane);
              e.dataTransfer.effectAllowed = "move";
              // Some browsers require some data on dataTransfer to fire dragover.
              e.dataTransfer.setData("text/plain", f.id);
            }}
            onDragEnd={() => {
              setDropTarget(null);
              endTabDrag();
            }}
            onDragOver={(e) => {
              // A tab from the other side, or one of this strip to reorder
              // (only the active side's tabs are reordered).
              const dragged = useTabDrag.getState().id;
              if (!dragged || dragged === f.id || (pane && !across)) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              const rect = e.currentTarget.getBoundingClientRect();
              const side = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
              if (dropTarget?.id !== f.id || dropTarget?.side !== side) {
                setDropTarget({ id: f.id, side });
              }
            }}
            onDragLeave={(e) => {
              // Only clear when leaving this tab entirely (not when entering a child).
              if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
              if (dropTarget?.id === f.id) setDropTarget(null);
            }}
            onDrop={(e) => {
              const fromId = useTabDrag.getState().id;
              const placement = dropTarget?.side ?? "before";
              if (across) {
                e.preventDefault();
                return dropAcross({ id: f.id, after: placement === "after" });
              }
              setDropTarget(null);
              endTabDrag();
              if (!fromId || fromId === f.id) return;
              e.preventDefault();
              reorderTabs(fromId, f.id, placement);
            }}
            className={cn(
              "group/tab relative flex shrink-0 cursor-pointer items-center gap-1.5 border-r text-[12px] transition-colors",
              pinned ? "px-2" : "px-3",
              // The side that is not active stays quiet, its shown tab too.
              isActive
                ? cn("bg-background", pane ? "text-muted-foreground" : "text-foreground")
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground"
            )}
            onClick={() => setActive(f.id)}
            onDoubleClick={() => keep?.(f.id)}
            onContextMenu={(e) => {
              if (!bar?.TabMenu) return;
              e.preventDefault();
              takeSide?.();
              setMenu({ fileId: f.id, x: e.clientX, y: e.clientY });
            }}
            onAuxClick={(e) => {
              // A middle click closes a tab, but never a pinned one.
              if (e.button === 1 && !pinned) {
                e.preventDefault();
                closeTab(f.id);
              }
            }}
            title={`${f.path}${pinned ? " (pinned)" : preview ? " (preview: the next file you open with one click takes its place; double-click to keep it)" : ""}`}
            data-pinned={pinned || undefined}
            data-preview={preview || undefined}
          >
            {isDropTarget && (
              <span
                className={cn(
                  "bg-primary pointer-events-none absolute inset-y-0 w-[2px]",
                  dropTarget?.side === "before" ? "left-0" : "right-0"
                )}
              />
            )}
            {f.Icon ? (
              <f.Icon className="text-muted-foreground size-3.5 shrink-0" />
            ) : (
              <FileText
                className={cn(
                  "size-3.5 shrink-0",
                  f.ext === "md" || f.ext === "mdx"
                    ? "text-blue-400"
                    : f.ext === "json" || f.ext === "jsonc"
                      ? "text-amber-400"
                      : "text-muted-foreground"
                )}
              />
            )}
            <span className={cn("truncate", !pinned && "max-w-[160px] sm:max-w-[220px]", preview && "italic")}>{pinned ? pinnedName(f.name) : f.name}</span>
            {!pinned && shared.has(f.name) && whereOf(f) && (
              <span className="text-muted-foreground max-w-[120px] truncate text-[11px]">{whereOf(f)}</span>
            )}
            {pinned && unsaved.has(f.id) && <span className="bg-foreground/70 size-2 shrink-0 rounded-full" title="Not saved" data-unsaved />}
            {pinned ? (
              <button
                type="button"
                className="hover:bg-accent hover:text-accent-foreground ml-0.5 flex size-4 items-center justify-center rounded-sm opacity-60 hover:opacity-100"
                onClick={(e) => {
                  e.stopPropagation();
                  if (!pane) bar?.unpin(f.id);
                }}
                aria-label={`Unpin ${f.name}`}
                title="Pinned: stays at the left, and Close others keeps it. Click to unpin."
              >
                <Pin className="size-3" />
              </button>
            ) : (
              <button
                type="button"
                className={cn(
                  "ml-1 flex size-5 items-center justify-center rounded-sm transition-opacity sm:size-4",
                  "hover:bg-accent hover:text-accent-foreground",
                  // Mobile + touch: always visible (no hover state). Desktop:
                  // keep the original hover-revealed behavior so non-active
                  // tabs stay visually quiet.
                  isActive || unsaved.has(f.id)
                    ? "opacity-60 hover:opacity-100"
                    : "opacity-60 sm:opacity-0 group-hover/tab:opacity-60 group-hover/tab:hover:opacity-100"
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(f.id);
                }}
                aria-label={`Close ${f.name}`}
                title={unsaved.has(f.id) ? "Not saved. Close (⌘W)" : "Close (⌘W)"}
                data-unsaved={unsaved.has(f.id) || undefined}
              >
                {unsaved.has(f.id) ? (
                  <>
                    {/* A dot for unsaved text; the cross shows under the pointer. */}
                    <span className="bg-foreground/70 size-2 rounded-full group-hover/tab:hidden" />
                    <X className="hidden size-3 group-hover/tab:block" />
                  </>
                ) : (
                  <X className="size-3" />
                )}
              </button>
            )}
            {isActive && (
              <span className={cn(pane ? "bg-muted-foreground/40" : "bg-primary", "absolute inset-x-0 top-0 h-[2px]")} />
            )}
          </div>
        );
      })}
    </div>
  );
  if (!bar) return list;
  const { Start, End, TabMenu } = bar;
  // The same shape for both sides of side by side, so a click that makes a
  // side active keeps its tabs in place under a drag that starts there.
  return (
    <div className={cn(BAR, "flex items-stretch")}>
      {!pane && <Start />}
      {list}
      <End overflow={overflow} otherSide={takeSide} />
      {menu && TabMenu && <TabMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

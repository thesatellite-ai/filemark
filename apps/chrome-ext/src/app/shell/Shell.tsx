import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { drawBlocksTo, SCROLL_CLAIM_EVENT } from "@filemark/core";
import { frontmatterLineOffset, MDXViewer } from "@filemark/mdx";
import { cn } from "@/lib/utils";
import { attachSide, setScrollTogether, sideChangedFile } from "./scrollTogether";
import { DRAWER_QUERY, isDrawerWidth, useLibrary, viewOfFile, type ViewMode } from "../store";
import { getHost, hostStorage, type Host, type PaneSide, type ScrollStore } from "../host";
import { createFSAAssetResolver } from "../adapters/fsaAssets";
import { sessionHandles } from "../sessionHandles";
import { useSettings } from "../settings";
import { runShellKey } from "../shellCommands";
import { useShellUi } from "../shellUi";
import { useUrlSync } from "../urlSync";
import { TopBar } from "./TopBar";
import { Sidebar } from "./Sidebar";
import { SidebarResizer } from "./SidebarResizer";
import { Viewer } from "./Viewer";
import { HostEditorPane } from "./HostEditorPane";
import { DocumentGuard } from "./DocumentBoundary";
import { ImageExportNote } from "./ImageExportNote";
import { PartBoundary } from "./PartBoundary";
import { endTabDrag, useTabDrag } from "./tabDrag";
import { ShownDocument } from "./shownDocument";
import { DropZone } from "./DropZone";
import { SearchPalette } from "./SearchPalette";
import { TabStrip } from "./TabStrip";
import { SkippedFileBanner } from "./SkippedFileBanner";
import { TaskPanel } from "./TaskPanel";
import { NotesProvider, NotesLayer, NotesPanel, useNotes } from "../notes";
import {
  RevisionProvider,
  RevisionBar,
  RevisionDiffView,
  RevisionPanel,
  RevisionPreview,
  useRevision,
} from "../revision";
import { revisionStore } from "../revisionStore";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { Maximize2, Minimize2, PanelTop } from "lucide-react";

export function Shell() {
  const hydrated = useLibrary((s) => s.hydrated);
  const sidebarOpen = useLibrary((s) => s.sidebarOpen);
  const fullscreen = useLibrary((s) => s.fullscreen);
  const readingMode = useLibrary((s) => s.readingMode);
  const tasksOpen = useLibrary((s) => s.tasksOpen);
  const notesOpen = useLibrary((s) => s.notesOpen);
  const sidebarDrawerClosed = useLibrary((s) => s.sidebarDrawerClosed);
  const closeSidebarDrawer = useLibrary((s) => s.closeSidebarDrawer);
  // Saved closed, so a sidebar that cannot be drawn stays out of the next start.
  const closeSidebar = useCallback(() => useLibrary.getState().setSidebarOpen(false), []);
  const toggleTasksPanel = useLibrary((s) => s.toggleTasksPanel);
  const toggleNotesPanel = useLibrary((s) => s.toggleNotesPanel);
  const openNotesPanel = useLibrary((s) => s.openNotesPanel);
  const activeFileName = useLibrary((s) =>
    s.activeFileId ? (s.files[s.activeFileId]?.name ?? "document.md") : "document.md",
  );
  // Raw markdown of the active file — passed to NotesLayer for its source-line
  // fallback (keeps the notes module decoupled from the store).
  const activeFileSource = useLibrary((s) =>
    s.activeFileId ? (s.files[s.activeFileId]?.content ?? "") : "",
  );
  const activeLineOffset = useMemo(() => frontmatterLineOffset(activeFileSource), [activeFileSource]);
  // Stable doc identity for revision mode — prefer the source URL / file://
  // path (survives reloads of the injected viewer, where the in-memory file id
  // is regenerated each load); fall back to the library path, then the id.
  const revDocKey = useLibrary((s) => {
    const f = s.activeFileId ? s.files[s.activeFileId] : null;
    if (!f) return "";
    // Two folders can hold the same relative path; where ids are stable they
    // tell such files apart.
    if (getHost().caps.managedLibrary) return f.id;
    return f.sourceUrl ?? f.path ?? f.id;
  });
  // Live rendered content for revision capture — ONLY the Viewer-published
  // `liveSource` (the single source of truth for what's on screen). We do NOT
  // fall back to the store's `files[id].content`: that's the initially-loaded
  // text and can differ from the live text, which would make capture fire twice
  // per edit (once per source) → spurious duplicate revisions. Empty until the
  // Viewer has published, which simply defers the first capture a beat.
  const revContent = useLibrary((s) =>
    s.liveSourceId && s.liveSourceId === s.activeFileId ? s.liveSource : "",
  );
  // Full-fidelity renderer for the revision inline preview — uses the SAME
  // MDXViewer as the live doc so frontmatter cards, callouts, and components
  // render identically (the lightweight react-markdown fallback would strip
  // them). Stable identity so it doesn't churn the provider value.
  const renderRevisionPreview = useCallback(
    (content: string): ReactNode => <PreviewMarkdown content={content} />,
    [],
  );
  const toggleFullscreen = useLibrary((s) => s.toggleFullscreen);
  const activeId = useLibrary((s) => s.activeFileId);
  const settings = useSettings((s) => s.settings);
  const patchJson = useSettings((s) => s.patchJson);
  const activeFileExt = useLibrary((s) =>
    s.activeFileId ? (s.files[s.activeFileId]?.ext ?? "") : "",
  );
  // "Bare" JSON view — the JSON viewer's bareView setting also drops the app
  // chrome (top bar, tabs, revision bar, sidebar, notes) so a JSON file renders
  // truly full-bleed, like a raw browser JSON view. JSON files only. Toggle it
  // back off from the extension options page.
  // Where the top bar is the window's title bar, only the JSON viewer itself
  // goes bare: every JSON file would otherwise lose the window controls.
  const { titleBar } = getHost().caps;
  const { SidePanel: HostSidePanel, split: splitParts } = getHost();
  // The host never changes while the page runs, so the hook is always called or never.
  const split = splitParts?.useSplit() ?? null;
  const together = split?.together ?? false;
  useEffect(() => setScrollTogether(together), [together]);
  // The side not shown because the window has no room for both.
  const hidden = split?.otherHidden ? (split.side === "left" ? "right" : "left") : null;
  // A tab dragged over the other side's document: it moves there, at the end.
  const dragFromPane = useTabDrag((s) => (s.id === null ? null : s.fromPane));
  const [dropDoc, setDropDoc] = useState<PaneSide | null>(null);
  const docDrop = (side: PaneSide) =>
    split && dragFromPane !== null && (split.side === side) === dragFromPane
      ? {
          onDragOver: (e: React.DragEvent) => {
            // The tab strip takes its own drops, at their place.
            if ((e.target as Element).closest("[role=tablist]")) return setDropDoc(null);
            e.preventDefault();
            setDropDoc(side);
          },
          onDragLeave: (e: React.DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropDoc(null);
          },
          onDrop: (e: React.DragEvent) => {
            setDropDoc(null);
            const { id, fromPane } = useTabDrag.getState();
            if (!id || (e.target as Element).closest("[role=tablist]")) return;
            e.preventDefault();
            endTabDrag();
            splitParts!.moveTab(id, !fromPane);
          },
        }
      : {};
  useEffect(() => {
    if (dragFromPane === null) setDropDoc(null);
  }, [dragFromPane]);
  // A press on a tab leaves the sides as they are: a click on it makes its
  // side active anyway, and a drag starts from where the tab is now.
  const focusUnlessTab = (e: React.PointerEvent, side: PaneSide) => {
    if (!(e.target as Element).closest("[role=tab]")) splitParts!.focus(side);
  };
  const dropMark = (side: PaneSide) =>
    dropDoc === side && <div className="bg-primary/10 ring-primary pointer-events-none absolute inset-0 z-30 ring-2 ring-inset" />;
  const mainRef = useRef<HTMLElement>(null);
  const sectionRef = useRef<HTMLElement>(null);
  const hasSplit = split !== null;
  // The width both sides share (a hidden one has none), so the host can tell when two fit.
  useLayoutEffect(() => {
    if (!hasSplit || !splitParts) return;
    const measure = (): void => splitParts.setRoom((mainRef.current?.offsetWidth ?? 0) + (sectionRef.current?.offsetWidth ?? 0));
    const observer = new ResizeObserver(measure);
    for (const el of [mainRef.current, sectionRef.current]) if (el) observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [hasSplit, splitParts]);
  const droppedSeveral = useShellUi((s) => s.droppedSeveral);
  const bareJson =
    !titleBar &&
    !droppedSeveral &&
    settings.json.bareView &&
    (activeFileExt === "json" || activeFileExt === "jsonc");
  // App chrome is hidden by fullscreen OR bare JSON view.
  const hideChrome = fullscreen || bareJson;
  useUrlSync();

  const searchOpen = useShellUi((s) => s.searchOpen);
  const setSearchOpen = (searchOpen: boolean) => useShellUi.setState({ searchOpen });
  // Set by the per-folder search icon in the Sidebar; cleared by the
  // chip inside the palette or when the palette closes.
  const searchScope = useShellUi((s) => s.searchScope);

  // Sidebar fires a scoped-search request via the store (so the button
  // doesn't need to thread a callback through three component layers).
  // We listen for the rev counter and open the palette pre-scoped.
  const scopedSearchRequest = useLibrary((s) => s.scopedSearchRequest);
  useEffect(() => {
    if (!scopedSearchRequest) return;
    useShellUi.setState({ searchScope: scopedSearchRequest.folderId, searchOpen: true });
  }, [scopedSearchRequest?.rev]);

  // Auto-collapse the sidebar drawer when the active file changes on a
  // mobile-width viewport (so picking a file from the slide-over closes
  // it and reveals the viewer underneath). No-op on md+ where sidebar
  // is in-flow next to the viewer.
  // Only the drawer closes: the saved setting stays, so the sidebar is back
  // when the window is wide again.
  useEffect(() => {
    if (!sidebarOpen || !activeId || !isDrawerWidth()) return;
    closeSidebarDrawer();
    // Run only when the active file id changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId]);

  // A wide window shows the sidebar as the setting says again.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(DRAWER_QUERY);
    const reopen = (): void => {
      if (!query.matches) useLibrary.setState({ sidebarDrawerClosed: false });
    };
    query.addEventListener("change", reopen);
    return () => query.removeEventListener("change", reopen);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc exits fullscreen regardless of shortcut settings — always safe.
      if (e.key === "Escape") {
        setSearchOpen(false);
        if (fullscreen) toggleFullscreen();
        return;
      }
      if (!getHost().ownsShortcuts) runShellKey(e, settings);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleFullscreen, fullscreen, settings]);

  if (!hydrated) {
    return (
      <div className="bg-background text-muted-foreground grid h-full place-items-center text-sm">
        Loading…
      </div>
    );
  }

  return (
    <RevisionProvider
      store={revisionStore}
      docKey={revDocKey}
      content={revContent}
      renderMarkdown={renderRevisionPreview}
    >
    <div className="bg-background text-foreground flex h-full w-full flex-col">
      {!hideChrome && (
        <>
          <TopBar onOpenSearch={() => setSearchOpen(true)} />
          <Separator />
        </>
      )}
      {hideChrome && titleBar && (
        <div className="h-7 shrink-0 [-webkit-app-region:drag]" aria-hidden />
      )}
      <NotesProvider fileId={activeId} fileName={activeFileName} store={getHost().notes} lineOffset={activeLineOffset}>
      <PublishApis />
      <div className="relative flex min-h-0 flex-1">
        {sidebarOpen && !sidebarDrawerClosed && !hideChrome && !readingMode && (
          <>
            {/* Mobile backdrop — clicking it closes the slide-over sidebar. */}
            <button
              type="button"
              aria-label="Close sidebar"
              onClick={closeSidebarDrawer}
              className={cn("fixed inset-x-0 bottom-0 z-30 bg-black/40 md:hidden", overlayTop())}
            />
            {/* Sidebar: fixed slide-over below md, in-flow on md+. */}
            <div className={cn("fixed bottom-0 left-0 z-40 flex shadow-xl md:static md:z-auto md:shadow-none", overlayTop())}>
              <PartBoundary name="The sidebar" place="panel" onClose={closeSidebar} closeLabel="Close the sidebar">
                <Sidebar />
              </PartBoundary>
              <SidebarResizer />
            </div>
          </>
        )}
        {HostSidePanel && !hideChrome && (
          <PartBoundary name={getHost().sidePanelPart?.name ?? "The side panel"} place="panel" onClose={getHost().sidePanelPart?.close}>
            <HostSidePanel />
          </PartBoundary>
        )}
        <main
          ref={mainRef}
          className="relative flex min-w-0 flex-1 flex-col"
          style={split ? { flexGrow: hidden ? Number(hidden === "right") : split.ratio, flexBasis: 0, overflowX: "clip" } : undefined}
          onPointerDownCapture={split ? (e) => focusUnlessTab(e, "left") : undefined}
          // Reached with Tab too, so Enter on a link there acts on this side.
          onFocusCapture={split ? () => splitParts!.focus("left") : undefined}
          {...docDrop("left")}
        >
          {dropMark("left")}
          {/* Hidden, not removed, when there is no room: it keeps its place and reloads. */}
          <div className="contents" style={hidden === "left" ? { display: "none" } : undefined}>
            <Pane side="left" split={split} hideChrome={hideChrome} activeId={activeId}>
              {!hideChrome && (!split || split.side === "left") && (
                <NotesLayer source={activeFileSource} onRequestOpen={openNotesPanel} />
              )}
            </Pane>
          </div>
          <ImageExportNote />
          {fullscreen && (
            <Button
              variant="ghost"
              size="sm"
              className="fixed right-3 top-3 z-50 size-7 p-0 opacity-60 hover:opacity-100"
              onClick={toggleFullscreen}
              title="Exit fullscreen (Esc or F)"
              aria-label="Exit fullscreen"
            >
              <Minimize2 className="size-4" />
            </Button>
          )}
          {!hideChrome && (
            <Button
              variant="ghost"
              size="sm"
              className="fixed bottom-3 right-3 z-40 size-7 p-0 opacity-40 transition-opacity hover:opacity-100"
              onClick={toggleFullscreen}
              title="Fullscreen (F)"
              aria-label="Fullscreen"
            >
              <Maximize2 className="size-4" />
            </Button>
          )}
          {/* Bare JSON view hides all chrome — provide one subtle escape so the
              user isn't stranded (the only other way out is the options page). */}
          {bareJson && (
            <Button
              variant="ghost"
              size="sm"
              className="fixed bottom-3 right-3 z-50 size-7 p-0 opacity-25 transition-opacity hover:opacity-100"
              onClick={() => void patchJson({ bareView: false })}
              title="Exit bare view — show the toolbar"
              aria-label="Exit bare view"
            >
              <PanelTop className="size-4" />
            </Button>
          )}
        </main>
        {split && splitParts && (
          <>
            {!hidden && <splitParts.Divider />}
            <section
              ref={sectionRef}
              className="relative flex min-w-0 flex-col"
              // A side never pushes the window wider, however narrow it gets.
              // A side shown alone takes all the width: grows adding up to less than 1 leave the rest empty.
              style={{ flexGrow: hidden === "left" ? 1 : 1 - split.ratio, flexBasis: 0, overflowX: "clip", ...(hidden === "right" && { display: "none" }) }}
              onPointerDownCapture={(e) => focusUnlessTab(e, "right")}
              onFocusCapture={() => splitParts.focus("right")}
              {...docDrop("right")}
            >
              {dropMark("right")}
              <Pane side="right" split={split} hideChrome={hideChrome} activeId={activeId}>
                {!hideChrome && split.side === "right" && (
                  <NotesLayer source={activeFileSource} onRequestOpen={openNotesPanel} />
                )}
              </Pane>
            </section>
          </>
        )}
        {tasksOpen && !fullscreen && !readingMode && (
          <>
            <button
              type="button"
              aria-label="Close tasks panel"
              onClick={toggleTasksPanel}
              className={cn("fixed inset-x-0 bottom-0 z-30 bg-black/40 md:hidden", overlayTop())}
            />
            <div className={cn("fixed bottom-0 right-0 z-40 flex shadow-xl md:static md:z-auto md:shadow-none", overlayTop())}>
              <Separator orientation="vertical" />
              <PartBoundary name="The task panel" place="panel" onClose={toggleTasksPanel}>
                <TaskPanel />
              </PartBoundary>
            </div>
          </>
        )}
        {notesOpen && !fullscreen && (
          <>
            <button
              type="button"
              aria-label="Close notes panel"
              onClick={toggleNotesPanel}
              className={cn("fixed inset-x-0 bottom-0 z-30 bg-black/40 md:hidden", overlayTop())}
            />
            <div className={cn("fixed bottom-0 right-0 z-40 flex shadow-xl md:static md:z-auto md:shadow-none", overlayTop())}>
              <Separator orientation="vertical" />
              <PartBoundary name="The notes panel" place="panel" onClose={toggleNotesPanel}>
                <NotesPanel onClose={toggleNotesPanel} />
              </PartBoundary>
            </div>
          </>
        )}
        {!fullscreen && <RevisionSidePanel />}
      </div>
      </NotesProvider>
      <DropZone />
      {/* Opening it again draws it again. */}
      <PartBoundary name="Quick search" place="float" resetKey={String(searchOpen)} onClose={() => setSearchOpen(false)}>
        <SearchPalette
          open={searchOpen}
          onOpenChange={setSearchOpen}
          scope={searchScope}
          onScopeChange={(searchScope) => useShellUi.setState({ searchScope })}
        />
      </PartBoundary>
      <RevisionDiffView />
    </div>
    </RevisionProvider>
  );
}

type SplitView = ReturnType<NonNullable<Host["split"]>["useSplit"]>;

/**
 * One pane: its tabs, the line above the document and the document. The
 * active pane (the only one without side by side) is the shell's own tabs;
 * the other shows the host's. The parts keep their places when the active
 * pane changes, so neither document is drawn again.
 */
function Pane({
  side,
  split,
  hideChrome,
  activeId,
  children,
}: {
  side: PaneSide;
  split: SplitView;
  hideChrome: boolean;
  activeId: string | null;
  /** Drawn over the document while this pane is active. */
  children: ReactNode;
}) {
  const host = getHost();
  const { ViewerOverlay: HostViewerOverlay, DocumentBar: HostDocumentBar } = host;
  const active = !split || split.side === side;
  const fileId = active ? activeId : split.otherFile;
  const hidden = split !== null && split.otherHidden && !active;
  // The box that scrolls this pane, for the line above the document.
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const scroll = split ? host.split!.scrollOf(side) : host.scroll;
  // Each file has its own view; the same file can have another one on the other side.
  const own = useLibrary((s) => viewOfFile(s, fileId));
  const view = active || !split ? own : split.otherView;
  // A side that cannot be drawn closes; a single pane closes its tab.
  const close = split ? () => host.split!.close(side) : activeId ? () => void useLibrary.getState().closeTab(activeId) : undefined;
  // The host never changes while the page runs, so the hook is always or never called.
  const editing = host.editor?.useEditing(fileId, side) ?? false;
  const HostEditor = host.editor?.Editor;
  // A page of the host (Settings, Help) in place of a document.
  const HostPage = fileId && host.pages?.tabOf(fileId) ? host.pages.View : undefined;
  return (
    <PartBoundary
      name={split ? `The ${side} side` : "The document area"}
      resetKey={fileId ?? ""}
      onClose={close}
      closeLabel={split ? "Close this side" : "Close this tab"}
    >
      {!hideChrome && <PaneTabStrip active={active} />}
      {active && <SkippedFileBanner />}
      {!hideChrome && active && !HostPage && <RevisionBar />}
      {HostDocumentBar &&
        !hideChrome &&
        !HostPage &&
        (active ? (
          <HostDocumentBar fileId={fileId} box={split ? box : undefined} />
        ) : (
          // Quieter on the side that is not active; its document stays full strength.
          <div className="opacity-60">
            <HostDocumentBar fileId={fileId} box={box} />
          </div>
        ))}
      {split?.otherHidden && active && <HiddenSideNote side={side === "left" ? "right" : "left"} fileId={split.otherFile} />}
      <RevisionMainArea active={active}>
        {HostPage && fileId ? (
          <HostPage id={fileId} active={active} />
        ) : editing && fileId && HostEditor ? (
          <HostEditorPane fileId={fileId} side={side} active={active} />
        ) : (
          <ViewerScroll scroll={scroll} side={side} active={active} onBox={setBox} measured={host.split !== undefined} hidden={hidden}>
            <PaneDocument fileId={fileId} active={active} view={view} />
          </ViewerScroll>
        )}
        {children}
      </RevisionMainArea>
      {HostViewerOverlay && active && <HostViewerOverlay />}
    </PartBoundary>
  );
}

/** A pane's document. Memoised so a tab switch on one side does not run the
 *  other side's (possibly very large) document through React again. */
const PaneDocument = memo(function PaneDocument({
  fileId,
  active,
  view,
}: {
  fileId: string | null;
  active: boolean;
  view: ViewMode;
}) {
  return (
    <DocumentGuard fileId={fileId} view={view}>
      <Viewer fileId={fileId} active={active} view={view} />
    </DocumentGuard>
  );
});

/** One quiet line while the other side has no room; a click shows that side
 *  instead of this one. */
function HiddenSideNote({ side, fileId }: { side: PaneSide; fileId: string | null }) {
  const name = useLibrary((s) => (fileId ? s.files[fileId]?.name : undefined));
  return (
    <button
      type="button"
      className="text-muted-foreground hover:text-foreground hover:bg-muted/60 shrink-0 truncate border-b px-3 py-1 text-left text-[11px]"
      onClick={() => getHost().split!.focus(side)}
      title="Show the other side instead of this one (⌥⌘\\)"
    >
      The {side} side{name ? ` (${name})` : ""} is hidden: the window has no room for both. Show it
    </button>
  );
}

/** A pane's tab strip: the shell's own tabs on the active side, the other
 *  pane's on the other. One component for both, so a click that makes a side
 *  active does not draw its strip anew under a tab being dragged. */
function PaneTabStrip({ active }: { active: boolean }) {
  const other = getHost().split?.useOtherTabs();
  return <TabStrip pane={active ? undefined : other} />;
}

/** Lets commands outside this tree reach the active file's notes and revisions. */
function PublishApis() {
  const notes = useNotes();
  const revision = useRevision();
  useEffect(() => {
    useShellUi.setState({ notes, revision });
  }, [notes, revision]);
  return null;
}

/**
 * Renders a revision's markdown with the app's real MDXViewer so a preview
 * looks exactly like the live doc. Mirrors Viewer.tsx's wiring (storage +
 * FSA asset resolver + `data-toc` gate) but with a NAMESPACED file id
 * (`::rev-preview`) so the preview's task/link/checkbox storage can never
 * collide with the real file's state. Read-only by usage.
 */
function PreviewMarkdown({ content }: { content: string }) {
  const file = useLibrary((s) => (s.activeFileId ? s.files[s.activeFileId] : null));
  const folder = useLibrary((s) => (file?.folderId ? s.folders[file.folderId] : null));
  const sessionRev = useLibrary((s) => s.sessionRev);

  const mdxFile = useMemo(
    () =>
      file
        ? {
            id: `${file.id}::rev-preview`,
            name: file.name,
            ext: file.ext,
            path: file.path,
            sourceUrl: file.sourceUrl,
          }
        : null,
    [file?.id, file?.name, file?.ext, file?.path, file?.sourceUrl],
  );
  const assets = useMemo(() => {
    const dirHandle = folder?.id ? sessionHandles.getDir(folder.id) : null;
    return createFSAAssetResolver(dirHandle, file?.path ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder?.id, file?.path, sessionRev]);

  if (!mdxFile) return null;
  // TOC closed for the preview — it's a read-only snapshot, not a navigation surface.
  return (
    <div data-toc="closed">
      <MDXViewer content={content} file={mdxFile} storage={hostStorage} assets={assets} />
    </div>
  );
}

/**
 * Main content area: shows the inline revision preview when one is active,
 * otherwise the normal viewer (its children). Lives inside RevisionProvider so
 * it can read the preview state.
 */
function RevisionMainArea({ active, children }: { active: boolean; children: React.ReactNode }) {
  const { preview } = useRevision();
  if (preview && active) return <RevisionPreview />;
  return <>{children}</>;
}

/**
 * A narrow window slides side panels over the page. Where the top bar is the
 * window's title bar they start below it, so the window controls never sit on
 * a panel and the bar's buttons stay usable.
 */
function overlayTop(): string {
  return getHost().caps.titleBar ? "top-11" : "top-0";
}

/** Right-rail revision history panel, shown when toggled open. */
function RevisionSidePanel() {
  const { panelOpen, closePanel } = useRevision();
  if (!panelOpen) return null;
  return (
    <>
      <button
        type="button"
        aria-label="Close revision panel"
        onClick={closePanel}
        className={cn("fixed inset-x-0 bottom-0 z-30 bg-black/40 md:hidden", overlayTop())}
      />
      <div className={cn("fixed bottom-0 right-0 z-40 flex shadow-xl md:static md:z-auto md:shadow-none", overlayTop())}>
        <Separator orientation="vertical" />
        <PartBoundary name="The history panel" place="panel" onClose={closePanel}>
          <RevisionPanel />
        </PartBoundary>
      </div>
    </>
  );
}

/**
 * Scroll-position memory per shown file.
 *
 * Saves the viewer's scrollTop on every scroll (per file id), then restores
 * it whenever the viewer draws another document. The viewer reports that in
 * the frame it draws it (ShownDocument), so the place is set before the first
 * paint: no jump from the top. Late growth (code colouring, diagrams, images)
 * is covered by pinning the offset across animation frames.
 *
 * Memory lives in a ref Map — ephemeral, in-memory only. Closing the
 * extension tab drops everything. No need to round-trip through IDB for
 * a UI nicety like this.
 */
const DOC_CONTAINER: React.CSSProperties = { containerType: "size", containerName: "fv-doc" };

function ViewerScroll({
  scroll,
  side,
  active,
  onBox,
  measured,
  hidden,
  children,
}: {
  /** Where the reader is in each file; without it, only while the page runs. */
  scroll: ScrollStore | undefined;
  side: PaneSide;
  /** The active pane's box is the one other code looks for: `data-fv-viewer-scroll`. */
  active: boolean;
  onBox(box: HTMLDivElement | null): void;
  /** The box is the `fv-doc` container, so the document fits its own width
   *  (the contents list of a narrow side), not the window's. */
  measured: boolean;
  /** Not shown for lack of room: it keeps its place for when it shows again. */
  hidden: boolean;
  children: React.ReactNode;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  // Read in effects that run once, so they see a later store too.
  const scrollRef = useRef(scroll);
  scrollRef.current = scroll;
  const setContainer = useCallback(
    (el: HTMLDivElement | null) => {
      containerRef.current = el;
      onBox(el);
    },
    [onBox],
  );
  const positions = useRef<Map<string, number>>(new Map());
  // The document on screen: not the active tab while the next one loads.
  const [shownId, setShownId] = useState<string | null>(null);
  // The same, set before paint: a scroll event can come before effects rerun.
  const shownRef = useRef<string | null>(null);
  // The last go-to request (a line, a task) seen here, so each is used once.
  // One for the document already on screen is the viewer's alone.
  const seenRequest = useRef(useLibrary.getState().scrollTarget);
  useEffect(
    () =>
      useLibrary.subscribe(({ scrollTarget }) => {
        if (scrollTarget?.fileId === shownRef.current) seenRequest.current = scrollTarget;
      }),
    [],
  );
  // True while the restore loop is mid-flight. Blocks the scroll
  // listener from saving the browser-clamped intermediate values
  // that fire as we set scrollTop on a still-loading body.
  const suppressSaveRef = useRef(false);
  // The box's scroll as last seen, so it is set only when it must move:
  // setting it makes the browser lay out the new document at once, and then
  // again before the first paint (half a second for a long document).
  const lastTopRef = useRef(0);

  // With two sides, this box can lead or follow when they scroll together.
  useEffect(() => {
    const el = containerRef.current;
    return el && measured ? attachSide(side, el) : undefined;
  }, [side, measured]);

  // Save on scroll (always for the shown document, except while
  // restore is running).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onScroll = () => {
      // A hidden box reads as scrolled to the top; its place is kept as it was.
      if (hiddenRef.current) return;
      lastTopRef.current = el.scrollTop;
      const id = shownRef.current;
      if (suppressSaveRef.current || !id) return;
      positions.current.set(id, el.scrollTop);
      scrollRef.current?.save(id, el.scrollTop);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);

  // Restore when the shown document changes. The new file's content loads + grows
  // asynchronously (markdown parse, shiki code highlight, mermaid /
  // schema diagrams, table layout, image load). The browser silently
  // clamps `scrollTop` to `scrollHeight - clientHeight`, so an early
  // restore to e.g. 1200px lands at 800px while the body is still 900
  // tall.
  //
  // While restoring we ALSO suppress the scroll listener (via a ref
  // flag), so the clamped intermediate values don't overwrite the
  // saved target with junk. Without this, an early `el.scrollTop = 1200`
  // → browser clamps to 800 → scroll event fires → onScroll writes
  // 800 to positions[id] → next restore lands at 800 forever.
  // Before paint, so the first frame of the document is already in place.
  // A missing file shows a message (no document), so it restores on return.
  useLayoutEffect(() => {
    shownRef.current = shownId;
    sideChangedFile(side);
    if (!shownId) return;
    // A request to go to a line of this document came with it (it is set right
    // after the tab opens, before the document is drawn): the viewer scrolls
    // there, and the saved place must not pull it back.
    const request = useLibrary.getState().scrollTarget;
    const asked = request !== seenRequest.current && request?.fileId === shownId;
    seenRequest.current = request;
    if (asked) return;
    const scroll = scrollRef.current;
    const target =
      // A host that keeps positions has them per tab group, so it goes first.
      scroll?.load(shownId) ?? positions.current.get(shownId) ?? 0;
    const el = containerRef.current;
    if (!el) return;
    if (target === 0 && lastTopRef.current === 0) return;
    // A long document lays out its blocks only near the screen: the ones
    // above the place are drawn first, so it shows the same text as before.
    drawBlocksTo(el, target);
    el.scrollTop = target;
    lastTopRef.current = target;
    if (target === 0) return;

    // Pin the scroll for up to 3s regardless of whether apply succeeds
    // early — late renders (shiki, mermaid, images) can re-layout the
    // body after the first success and shift scrollTop by 50–100px.
    // Re-pinning every frame keeps it nailed.
    //
    // We bail the moment the user grabs the scroll themselves (wheel,
    // touch drag, keyboard nav, scrollbar drag). Otherwise the pin
    // would fight every input → frozen scroll.
    const MAX_MS = 3000;
    const startedAt = performance.now();
    let cancelled = false;
    let userTookOver = false;
    suppressSaveRef.current = true;
    const scrollTargetAtStart = useLibrary.getState().scrollTarget;

    const stop = () => {
      cancelled = true;
      userTookOver = true;
      suppressSaveRef.current = false;
      el.removeEventListener("wheel", stop);
      el.removeEventListener("touchstart", stop);
      el.removeEventListener("keydown", stop);
      el.removeEventListener(SCROLL_CLAIM_EVENT, stop);
      el.removeEventListener("mousedown", onMouseDown);
    };
    // Scrollbar drag fires `mousedown` on the container body but not
    // on its content children. Distinguish via `event.target === el`
    // (the scrollbar grabs the container itself, not its inner div).
    const onMouseDown = (e: MouseEvent) => {
      if (e.target === el) stop();
    };
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("touchstart", stop, { passive: true });
    el.addEventListener("keydown", stop);
    el.addEventListener(SCROLL_CLAIM_EVENT, stop);
    el.addEventListener("mousedown", onMouseDown);

    const tick = () => {
      if (cancelled || userTookOver) return;
      // Hosts that restore scroll across launches pin on almost every open, so
      // a request to go to a line or task wins over the restored offset.
      if (scroll && useLibrary.getState().scrollTarget !== scrollTargetAtStart) {
        stop();
        return;
      }
      // Re-pin to target every frame.
      if (el.scrollTop !== target) {
        el.scrollTop = target;
      }
      if (performance.now() - startedAt > MAX_MS) {
        // Window closed normally — release the listener. If we never
        // reached target (content too short after 3s), save the
        // clamped value so we don't keep over-shooting on the next
        // visit.
        if (el.scrollTop !== target) {
          positions.current.set(shownId, el.scrollTop);
        }
        suppressSaveRef.current = false;
        stop();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);

    return () => {
      stop();
    };
  }, [shownId]);

  // Shown again: back to where the reader was.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!hidden && el && el.scrollTop !== lastTopRef.current) el.scrollTop = lastTopRef.current;
  }, [hidden]);

  return (
    <div
      ref={setContainer}
      {...(active ? { "data-fv-viewer-scroll": "" } : { "data-fv-pane-scroll": "" })}
      className="relative flex-1 overflow-auto"
      style={measured ? DOC_CONTAINER : undefined}
    >
      <ShownDocument.Provider value={setShownId}>{children}</ShownDocument.Provider>
    </div>
  );
}

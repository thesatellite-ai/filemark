import { isDarkTheme } from "@filemark/core";
import {
  FolderOpen,
  List,
  PanelLeft,
  Crosshair,
  ExternalLink,
  RefreshCw,
  Search,
  Settings,
  Star,
  Sun,
  Moon,
  BookOpenText,
  BookOpen,
  ListTodo,
  StickyNote,
  History,
  GitBranch,
  Rocket,
  LifeBuoy,
} from "lucide-react";
import { useEffect, useState } from "react";
import { activeView, useLibrary } from "../store";
import { useRevision } from "../revision";
import { getHost } from "../host";
import { isInjectMode } from "../urlSync";
import {
  isFileAccessAllowed,
  isRemoteAllowed,
  openWelcome,
} from "@/lib/permissions";
import { sessionHandles } from "../sessionHandles";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ThemePopover } from "./ThemePopover";
import { FileActions } from "./FileActions";
import { LINKS } from "@/lib/links";
import { cn } from "@/lib/utils";


export function TopBar({ onOpenSearch }: { onOpenSearch: () => void }) {
  const { caps, text, TopBarStart, TopBarActions, ...host } = getHost();
  const version = host.version();
  const toggleSidebar = useLibrary((s) => s.toggleSidebar);
  const toggleToc = useLibrary((s) => s.toggleToc);
  const toggleTasksPanel = useLibrary((s) => s.toggleTasksPanel);
  const toggleNotesPanel = useLibrary((s) => s.toggleNotesPanel);
  const notesOpen = useLibrary((s) => s.notesOpen);
  // Revision mode is per-doc + persisted (chrome.storage), so it comes from the
  // RevisionProvider context, not the zustand store. The toolbar icon toggles
  // revision mode on/off; the history list/panel opens from the revision bar.
  const { tracked: revisionTracked, toggleTracked: toggleRevision } = useRevision();
  const toggleReadingMode = useLibrary((s) => s.toggleReadingMode);
  const readingMode = useLibrary((s) => s.readingMode);
  const viewMode = useLibrary(activeView);
  const setViewMode = useLibrary((s) => s.setViewMode);
  const revealActiveInSidebar = useLibrary((s) => s.revealActiveInSidebar);
  const tasksOpen = useLibrary((s) => s.tasksOpen);
  const toggleAutoRefresh = useLibrary((s) => s.toggleAutoRefresh);
  const autoRefresh = useLibrary((s) => s.autoRefresh);
  const autoRefreshMs = useLibrary((s) => s.autoRefreshMs);
  const addFolder = useLibrary((s) => s.addFolder);
  const theme = useLibrary((s) => s.theme);
  const activeFile = useLibrary((s) =>
    s.activeFileId ? s.files[s.activeFileId] : null
  );
  const toggleStar = useLibrary((s) => s.toggleStar);

  // Setup status for the toolbar "Setup" button. Only meaningful in the
  // standalone app (the injected viewer's content-script context has no
  // chrome.permissions / chrome.extension). `null` = unknown/not-app; the dot
  // shows only when we positively know a gate is off.
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null);
  useEffect(() => {
    if (caps.injected || !caps.setup) return;
    let active = true;
    const check = () => {
      void Promise.all([isFileAccessAllowed(), isRemoteAllowed()]).then(
        ([file, remote]) => {
          if (active) setSetupComplete(file && remote);
        },
      );
    };
    check();
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onVisible);
    chrome.permissions?.onAdded?.addListener(check);
    chrome.permissions?.onRemoved?.addListener(check);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVisible);
      chrome.permissions?.onAdded?.removeListener(check);
      chrome.permissions?.onRemoved?.removeListener(check);
    };
  }, [caps]);

  const onPickFolder = async () => {
    if (!host.canPickFolder()) return;
    try {
      const result = await host.pickFolder();
      if (!result) return;
      sessionHandles.register(
        result.folder.id,
        result.folder.handle!,
        result.fileHandles
      );
      await addFolder(result.folder, result.files);
      useLibrary.setState((s) => ({ sessionRev: s.sessionRev + 1 }));
    } catch (e) {
      if ((e as DOMException)?.name !== "AbortError") console.error(e);
    }
  };

  return (
    <header
      className={cn(
        "bg-background flex h-11 shrink-0 items-center gap-1 overflow-x-auto px-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        host.topBarClassName,
      )}
    >
      {/* A host start (the project switcher) can shorten its name, so that
          group may shrink; the plain brand keeps its width. */}
      <div className={cn("flex items-center gap-1", TopBarStart ? "min-w-0" : "shrink-0")}>
        {/* Library/multi-file controls (sidebar toggle, Open Folder, reveal-in-
            sidebar) are hidden in the injected file:// viewer: it shows a single
            file with the sidebar collapsed, so they have nothing to act on. */}
        {!isInjectMode() && (
          <IconBtn
            onClick={host.toggleSidebar ?? toggleSidebar}
            title="Toggle sidebar (⌘B)"
            aria-label="Toggle sidebar"
          >
            <PanelLeft className="size-4" />
          </IconBtn>
        )}
        {/* Brand doubles as the website link (logo-home convention). */}
        {TopBarStart ? (
          <TopBarStart />
        ) : (
          <button
            type="button"
            onClick={() => host.openExternal(LINKS.website)}
            title="Open the Filemark website & docs"
            aria-label="Open the Filemark website and docs"
            className="hover:bg-accent hover:text-accent-foreground group flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-sm font-semibold tracking-tight transition-colors"
          >
            <BookOpenText className="text-primary size-4" />
            <span className="hidden sm:inline">Filemark</span>
            {version && (
              <span className="text-muted-foreground hidden text-[10px] font-normal tabular-nums sm:inline">
                v{version}
              </span>
            )}
            {/* External-link hint so it's clear the brand opens the website/docs. */}
            <ExternalLink className="text-muted-foreground size-3 opacity-50 transition-opacity group-hover:opacity-100" />
          </button>
        )}
      </div>

      {/* Room for the star and file actions, so they never slide under the
          buttons beside them when the bar is narrow. */}
      <div className={cn("@container flex flex-1 items-center justify-center gap-1.5", activeFile ? "min-w-16" : "min-w-0")}>
        {activeFile && (
          <>
            {/* Left out where only a letter or two of it would fit. */}
            <span
              className="text-muted-foreground hidden max-w-[520px] truncate text-xs sm:@[10rem]:inline"
              title={activeFile.path}
            >
              {activeFile.path}
            </span>
            <IconBtn
              onClick={() => toggleStar(activeFile.id)}
              title={activeFile.starred ? "Unstar" : "Star"}
              aria-label={activeFile.starred ? "Unstar" : "Star"}
            >
              <Star
                className={cn(
                  "size-3.5",
                  activeFile.starred && "fill-yellow-400 text-yellow-400"
                )}
              />
            </IconBtn>
            <FileActions file={activeFile} />
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {/* ── PER-FILE actions: everything here operates on the ACTIVE document
            (refresh/reload its content, jump to it, toggle per-doc panels). Kept
            together + adjacent to the file identity so "stuff about this file" is
            one visual group, distinct from the app-level controls after the
            divider. ── */}
        <IconBtn
          onClick={toggleRevision}
          title={
            revisionTracked
              ? "Revision mode on — snapshotting changes. Click to stop."
              : "Revision mode — cache + diff this doc as it changes"
          }
          aria-label="Revision mode"
          aria-pressed={revisionTracked}
          fold="wide"
          className={cn(revisionTracked && "bg-accent text-accent-foreground")}
        >
          <History
            className={cn("size-4", revisionTracked && "text-emerald-500")}
          />
        </IconBtn>
        <IconBtn
          onClick={toggleNotesPanel}
          title="AI notes — highlight text to add review notes"
          aria-label="Notes panel"
          fold="narrow"
          className={cn(notesOpen && "bg-accent text-accent-foreground")}
        >
          <StickyNote className="size-4" />
        </IconBtn>
        {isInjectMode() ? (
          <IconBtn
            // file:// pages have an opaque (null) origin, so the content
            // script can't fetch the file to re-read it (CORS blocks the
            // file: scheme). Reloading the page makes Chrome re-read the
            // file from disk and re-inject with fresh content.
            onClick={() => window.location.reload()}
            title="Reload this file from disk"
            aria-label="Reload from source"
          >
            <RefreshCw className="size-4" />
          </IconBtn>
        ) : caps.liveReload ? null : (
          <IconBtn
            onClick={toggleAutoRefresh}
            title={
              autoRefresh
                ? `Auto-refresh on — polling active file + all folders every ${(autoRefreshMs / 1000).toFixed(1)}s. Click to stop.`
                : `Auto-refresh off — click to poll every ${(autoRefreshMs / 1000).toFixed(1)}s.`
            }
            aria-label="Auto-refresh"
            aria-pressed={autoRefresh}
          >
            <RefreshCw
              className={cn(
                "size-4 transition-colors",
                autoRefresh && "text-emerald-500",
              )}
            />
          </IconBtn>
        )}
        <IconBtn
          onClick={toggleToc}
          title="Table of contents"
          aria-label="TOC"
          className="hidden md:inline-flex"
        >
          <List className="size-4" />
        </IconBtn>
        {activeFile && !isInjectMode() && (
          <IconBtn
            onClick={revealActiveInSidebar}
            title="Reveal current file in sidebar"
            aria-label="Reveal in sidebar"
            className="hidden md:inline-flex"
          >
            <Crosshair className="size-4" />
          </IconBtn>
        )}
        {/* GitHub-flavored preview toggle — markdown files only. One click to
            see the doc as GitHub would render it (plain GFM, no filemark
            components); click again to return to the rich view. */}
        {activeFile &&
          (activeFile.ext === "md" ||
            activeFile.ext === "mdx" ||
            activeFile.ext === "markdown") && (
            <IconBtn
              onClick={() =>
                setViewMode(viewMode === "github" ? "rendered" : "github")
              }
              title={
                viewMode === "github"
                  ? "Exit GitHub preview — back to the rich Filemark view"
                  : "GitHub preview — how this renders on GitHub"
              }
              aria-label="GitHub preview"
              aria-pressed={viewMode === "github"}
              fold="wide"
              className={cn(
                viewMode === "github" && "bg-accent text-accent-foreground",
              )}
            >
              <GitBranch
                className={cn(
                  "size-4",
                  viewMode === "github" && "text-emerald-500",
                )}
              />
            </IconBtn>
          )}
        {/* Reading mode only hides the sidebar + tasks panel — both already
            off in the injected single-file viewer, so the toggle is a no-op
            there. Hide it in inject (like the other library-only controls). */}
        {!isInjectMode() && (
          <IconBtn
            onClick={toggleReadingMode}
            title={readingMode ? "Exit reading mode (⇧F)" : "Reading mode (⇧F)"}
            aria-label="Reading mode"
            fold="wide"
            className={cn(readingMode && "bg-accent text-accent-foreground")}
          >
            <BookOpen className="size-4" />
          </IconBtn>
        )}
        {isInjectMode() && activeFile?.sourceUrl && (
          <IconBtn
            onClick={() => {
              const target = `${chrome.runtime.getURL("src/app/index.html")}?openFile=${encodeURIComponent(activeFile.sourceUrl ?? "")}`;
              window.open(target, "_blank");
            }}
            title="Open in full Filemark (new tab)"
            aria-label="Open in full Filemark"
          >
            <ExternalLink className="size-4" />
          </IconBtn>
        )}

        {/* Divider between per-file actions and app-level controls. */}
        <span className="bg-border mx-1 h-5 w-px" aria-hidden data-fold="narrow" />

        {/* ── GLOBAL / app controls: act on the library or the whole app, not the
            active document. ── */}
        {!isInjectMode() && host.canPickFolder() && (
          <Button
            variant="outline"
            size="sm"
            className="hidden h-7 px-2 text-xs font-normal sm:inline-flex"
            onClick={onPickFolder}
            aria-label={text.openFolder}
            title={text.openFolder}
          >
            <FolderOpen className="size-3.5" />
            <span className="hidden sm:inline"> {text.openFolder}</span>
          </Button>
        )}
        {host.github?.AddButton && <host.github.AddButton />}
        <IconBtn onClick={onOpenSearch} title="Search (⌘K)" aria-label="Search">
          <Search className="size-4" />
        </IconBtn>
        {TopBarActions && <TopBarActions />}
        <IconBtn
          onClick={toggleTasksPanel}
          title="Tasks panel (⌘T)"
          aria-label="Tasks panel"
          fold="tight"
          className={cn(tasksOpen && "bg-accent text-accent-foreground")}
        >
          <ListTodo className="size-4" />
        </IconBtn>
        {!isInjectMode() && caps.setup && (
          <IconBtn
            onClick={openWelcome}
            title={
              setupComplete === false
                ? "Finish setup — some local or remote files won't render yet"
                : "Setup"
            }
            aria-label="Setup"
          >
            <span className="relative inline-flex">
              <Rocket className="size-4" />
              {setupComplete === false && (
                <span className="ring-background absolute -right-1 -top-1 size-2 rounded-full bg-amber-500 ring-2" />
              )}
            </span>
          </IconBtn>
        )}
        <IconBtn
          onClick={host.openHelp ?? (() => host.openExternal(LINKS.issues))}
          title={host.openHelp ? "Help" : "Report an issue / get support"}
          fold="wide"
          aria-label={
            host.openHelp ? "Help" : "Report an issue or get support on GitHub"
          }
        >
          <LifeBuoy className="size-4" />
        </IconBtn>
        <ThemePopover>
          <Button
            variant="ghost"
            size="sm"
            className="size-7 p-0"
            data-fold="tight"
            aria-label="Appearance"
            title="Appearance"
          >
            {isDarkTheme(theme.mode) ? (
              <Moon className="size-4" />
            ) : (
              <Sun className="size-4" />
            )}
          </Button>
        </ThemePopover>
        <IconBtn
          onClick={host.openSettings}
          title="Options"
          aria-label="Options"
        >
          <Settings className="size-4" />
        </IconBtn>
      </div>
    </header>
  );
}

function IconBtn({
  children,
  onClick,
  title,
  "aria-label": ariaLabel,
  className,
  fold,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  title?: string;
  "aria-label"?: string;
  className?: string;
  /**
   * Marks a button a host may hide when its bar is narrow ("wide" goes
   * first, "narrow" later, "tight" last). Only a host that can still reach it another way
   * (a command palette) hides it; the mark alone changes nothing.
   */
  fold?: "wide" | "narrow" | "tight";
}) {
  // The host may run another key than the one written in the title.
  const shown = (title && getHost().buttonTitle?.(ariaLabel ?? title, title)) || title;
  const button = (
    <Button
      variant="ghost"
      size="sm"
      className={cn("size-7 p-0", className)}
      onClick={onClick}
      data-fold={shown ? undefined : fold}
      // Native `title=` kept too for screen-reader / right-click-info
      // discoverability; the Base UI Tooltip provides the visible UX.
      title={shown}
      aria-label={ariaLabel ?? title}
    >
      {children}
    </Button>
  );
  if (!shown) return button;
  // Prefer children over `render={…}` for the trigger — see CLAUDE.md
  // base-ui quirks (render with a nested component throws #31).
  return (
    <Tooltip>
      <TooltipTrigger data-fold={fold}>{button}</TooltipTrigger>
      <TooltipContent>{shown}</TooltipContent>
    </Tooltip>
  );
}

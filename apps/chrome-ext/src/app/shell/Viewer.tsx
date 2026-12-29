import { type ReactElement, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { drawTo, SCROLL_CLAIM_EVENT, useKept, whenRead } from "@filemark/core";
import { useLibrary, type LibraryState, type ScrollTarget } from "../store";
import { showSource } from "../shownSources";
import { useTaskIndex } from "../taskIndex";
import { useLinkIndex } from "../linkIndex";
import { getRenderer } from "../registry";
import { getHost, hostStorage } from "../host";
import { findSourceElement, revealSourceTarget, sourceLineRange } from "../sourceTarget";
import { createFSAAssetResolver } from "../adapters/fsaAssets";
import { sessionHandles } from "../sessionHandles";
import { isInjectMode } from "../urlSync";
import { readFileAsText } from "../fs";
import { settle, settleLater } from "../renderGuard";
import { ShownDocument } from "./shownDocument";
import { afterPaint, drawnText, keepDrawnText, WAIT_FOR_PAINT_FROM_CHARS } from "./opening";
import {
  MDXViewer,
  GithubMarkdown,
  BacklinksProvider,
  frontmatterLineOffset,
  TASKS_OFF_PAGE_FROM_CHARS,
  type Backlink,
} from "@filemark/mdx";
import { WELCOME_DOC } from "../welcomeDoc";
import { AlertCircle, FileText, FileX2 } from "lucide-react";
import { RawView } from "./RawView";
import { SkippedFileView } from "./SkippedFileBanner";
import { useLineAcrossViews } from "./viewSwitch";
import { useSettings } from "../settings";
import { ensureGithubCss, isGithubCssReady } from "../githubCss";
import type { ViewerProps } from "@filemark/core";

/** Jump targets already scrolled to. Kept outside the view, which is made
 *  again for each file. */
const usedTargets = new WeakSet<ScrollTarget>();

/** Draws one file: `fileId`, or the shown tab. Only the `active` pane's viewer
 *  speaks for the window: it publishes its text and takes go-to requests.
 *  `view`: how this pane shows it; left out, the view mode setting. */
export function Viewer({
  fileId,
  active = true,
  view,
}: { fileId?: string | null; active?: boolean; view?: LibraryState["viewMode"] } = {}) {
  const shownTab = useLibrary((s) => s.activeFileId);
  const activeId = fileId === undefined ? shownTab : fileId;
  const githubWidth = useLibrary((s) => s.theme.githubWidth);
  const file = useLibrary((s) => (activeId ? s.files[activeId] : null));
  const folder = useLibrary((s) =>
    file?.folderId ? s.folders[file.folderId] : null
  );
  const sessionRev = useLibrary((s) => s.sessionRev);
  const fileRev = useLibrary((s) => (activeId ? (s.fileRevs[activeId] ?? 0) : 0));
  const setting = useLibrary((s) => s.viewMode);
  const viewMode = view ?? setting;
  const tocOpen = useLibrary((s) => s.tocOpen);
  const autoRefresh = useLibrary((s) => s.autoRefresh);
  const autoRefreshMs = useLibrary((s) => s.autoRefreshMs);
  const scrollTarget = useLibrary((s) => s.scrollTarget);
  const jsonSettings = useSettings((s) => s.settings.json);
  const indexFile = useTaskIndex((s) => s.indexFile);
  const indexLinkFile = useLinkIndex((s) => s.indexFile);
  const linkIndex = useLinkIndex((s) => s.index);
  const backlinksFor = useLinkIndex((s) => s.backlinksFor);
  const setActive = useLibrary((s) => s.setActive);
  const skipped = useLibrary((s) => s.skippedFile);
  const cacheFileContent = useLibrary((s) => s.cacheFileContent);
  const [content, setContent] = useState<string | null>(null);
  // Typed and not saved: the page shows it; tasks, links and revisions keep the disk's text.
  const unsaved = (getHost().editor?.useUnsavedText ?? noUnsavedText)(activeId);
  // Tracks which file the current `content` state is actually for.
  // Needed because after a file switch `content` is still the previous
  // file's text until the new one is read. It is never drawn under the new
  // tab. Updated whenever setContent() is called with new bytes.
  const [contentFileId, setContentFileId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // On a switch, in the same frame: the text this file had when last drawn, if
  // it is short (then read again below), and no error of the file before.
  const [openedId, setOpenedId] = useState<string | null>(null);
  if (openedId !== activeId) {
    setOpenedId(activeId);
    if (error !== null) setError(null);
    const last = activeId && contentFileId !== activeId ? drawnText(activeId) : undefined;
    if (last !== undefined) {
      setContent(last);
      setContentFileId(activeId);
    }
  }
  // Keep the latest content in a ref so the poll callback can compare without
  // re-binding the interval on every render.
  const contentRef = useRef<string | null>(null);
  useEffect(() => {
    contentRef.current = content;
  }, [content]);
  const contentFileIdRef = useRef<string | null>(null);
  useEffect(() => {
    contentFileIdRef.current = contentFileId;
    if (contentFileId && content !== null) keepDrawnText(contentFileId, content);
  }, [content, contentFileId]);
  // The text the page is drawn from, for finding a line in it.
  const drawnRef = useRef<string | null>(null);
  drawnRef.current = unsaved ?? content;
  // The drawn view (raw or rendered): a switch between them keeps the line at the top.
  const viewRef = useRef<HTMLDivElement | null>(null);
  useLineAcrossViews(activeId ?? null, viewMode, content !== null && contentFileId === activeId, viewRef, drawnRef);

  // Render guard: the file was armed before it became active (store.setActive /
  // guarded hydrate / inject bootstrap). Once its content has committed and
  // had SETTLE_MS to finish post-mount work, it counts as loaded. A load error
  // also counts — the tab is clearly not frozen. See renderGuard.ts.
  useEffect(() => {
    if (contentFileId) return settleLater(contentFileId);
  }, [contentFileId]);
  useEffect(() => {
    if (error && activeId) void settle(activeId);
  }, [error, activeId]);

  // Publish the live rendered content to the store so revision mode captures
  // the CURRENT text (the store's files[id].content is only the initially-
  // loaded text; refreshes update this local `content`, not that). Gated on
  // contentFileId so we never publish the previous file's bytes mid-swap.
  const setLiveSource = useLibrary((s) => s.setLiveSource);
  useEffect(() => {
    if (active && contentFileId && content != null) setLiveSource(contentFileId, content);
  }, [active, content, contentFileId, setLiveSource]);
  // Every viewer's text, for code that works on either pane (line numbers,
  // change marks); dropped when this viewer draws something else or goes.
  const viewerKey = useId();
  useEffect(() => {
    const drawn = contentFileId === activeId ? (unsaved ?? content) : content;
    showSource(viewerKey, contentFileId && drawn != null ? { fileId: contentFileId, text: drawn } : null);
  }, [viewerKey, content, contentFileId, unsaved, activeId]);
  useEffect(() => () => showSource(viewerKey, null), [viewerKey]);

  // Initial / reactive load — runs whenever the active file or the live
  // session rev changes.
  useEffect(() => {
    if (!file) {
      setContent(null);
      setContentFileId(null);
      setError(null);
      return;
    }
    // Nothing to read. The bytes on screen stay in state, so the file is back
    // at once when the host reports it again.
    if (file.missing) return;
    let cancelled = false;

    // A long text blocks the page while it is drawn, so the sign that the
    // file is opening is painted first.
    const show = async (text: string) => {
      if (contentFileIdRef.current !== file.id && text.length >= WAIT_FOR_PAINT_FROM_CHARS) await afterPaint();
      if (cancelled) return;
      setContent(text);
      setContentFileId(file.id);
      setError(null);
    };

    const load = async () => {
      // Prefer folder handle when available (freshest content from disk).
      if (file.folderId) {
        const handle = sessionHandles.getFile(file.folderId, file.id);
        if (handle) {
          try {
            const text = await readFileAsText(handle);
            await show(text);
            if (!cancelled) {
              // Refresh the offline cache with the freshest bytes so a reload
              // renders this file without needing a re-grant (and so files
              // added before offline-caching existed get cached on first view).
              cacheFileContent(file.id, text);
            }
            return;
          } catch (e) {
            if (!cancelled) setError(String((e as Error)?.message ?? e));
            return;
          }
        }
      }

      // Loose single-file drop with a live handle (set at drop time + after
      // hydrate's silent restore) — re-read from disk every load so saves
      // outside Filemark are picked up after a page reload.
      if (!file.folderId) {
        const looseHandle = sessionHandles.getLoose(file.id);
        if (looseHandle) {
          try {
            await show(await readFileAsText(looseHandle));
            return;
          } catch {
            /* fall through to other intake paths */
          }
        }
      }

      // Intercept / drag-drop with known file:// URL — fetch the raw file.
      // Extension pages with "Allow access to file URLs" can fetch file://.
      if (file.sourceUrl && file.sourceUrl.startsWith("file://")) {
        try {
          const r = await fetch(file.sourceUrl);
          if (r.ok) {
            await show(await r.text());
            return;
          }
        } catch {
          /* fall through */
        }
      }

      // Fallback: cached in-memory content if we already have it.
      // (Drop files with no handle land here — frozen at drop time.)
      if (file.content !== undefined) {
        await show(file.content);
        return;
      }

      if (!cancelled) {
        setError(
          "Folder access needs to be re-granted. Use the sidebar's “Reconnect folder”."
        );
        setContent(null);
        setContentFileId(null);
      }
    };

    // A re-load of the file on screen (session handles registered again, a
    // folder rescan) keeps its text drawn and swaps it only if the bytes
    // differ, so the page keeps its place and does not flicker.
    void load();
    return () => {
      cancelled = true;
    };
    // Key by file.id (not the whole file object) so re-activating the same
    // tab — which mutates the files map's object identity for lastOpenedAt —
    // doesn't force a reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.id, file?.missing, sessionRev, fileRev]);

  // Auto-refresh loop. Only runs for files that have a refreshable source
  // (folder handle or file:// sourceUrl). Compares new content to previous
  // to avoid triggering re-renders when nothing has changed on disk.
  useEffect(() => {
    if (!autoRefresh || !file) return;
    // The injected viewer runs in the page's opaque origin, where fetching a
    // file:// URL is CORS-blocked — refresh there is a full page reload, not
    // a re-read. Skip the fetch-based loop to avoid console errors.
    if (isInjectMode() || getHost().caps.liveReload) return;
    const refreshable = fileIsRefreshable(file, sessionHandles);
    if (!refreshable) return;

    let cancelled = false;
    const tick = async () => {
      if (cancelled) return;
      try {
        const next = await readLatest(file);
        if (cancelled || next === null) return;
        if (next !== contentRef.current) {
          setContent(next);
          setContentFileId(file.id);
        }
      } catch {
        /* swallow — one tick failure shouldn't break the loop */
      }
    };
    const handle = window.setInterval(tick, Math.max(250, autoRefreshMs));
    return () => {
      cancelled = true;
      window.clearInterval(handle);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRefresh, autoRefreshMs, file?.id, sessionRev]);

  // Re-read the active file whenever the user tabs back to Filemark.
  // Independent of the autoRefresh setting (no polling overhead while
  // idle, but always fresh on focus). Common workflow: edit doc in
  // VS Code -> save -> ⌘-tab back to Filemark -> see the change without
  // having to drop the file again.
  useEffect(() => {
    if (!file) return;
    // See note above — no fetch-based re-read in the injected viewer.
    if (isInjectMode() || getHost().caps.liveReload) return;
    if (!fileIsRefreshable(file, sessionHandles)) return;

    let cancelled = false;
    const reread = async () => {
      try {
        const next = await readLatest(file);
        if (cancelled || next === null) return;
        if (next !== contentRef.current) {
          setContent(next);
          setContentFileId(file.id);
        }
      } catch {
        /* swallow — focus-driven re-read failures shouldn't surface */
      }
    };

    const onFocus = () => void reread();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void reread();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file?.id]);

  // Feed the cross-file task index every time content changes for this
  // file. The index dedupes by content hash so repeated calls with the
  // same bytes are cheap no-ops. Only runs for markdown-ish files —
  // parsing JSON / schema files as "tasks" would produce nothing anyway
  // but we guard explicitly to avoid pointless hash work at scale.
  useEffect(() => {
    if (!file || content == null) return;
    const ext = file.ext.toLowerCase();
    if (ext !== "md" && ext !== "mdx" && ext !== "markdown") return;
    indexFile(file.id, content, file.name, file.path);
    if (content.length < TASKS_OFF_PAGE_FROM_CHARS) {
      indexLinkFile(file.id, content, file.name, file.path);
      return;
    }
    // A long file's links are read in a task of their own, not in the one
    // that draws its first screen (5 MB: about 0.1 s; BIG_FILES.md, Findings).
    const later = window.setTimeout(() => indexLinkFile(file.id, content, file.name, file.path));
    return () => window.clearTimeout(later);
  }, [file, content, indexFile, indexLinkFile]);

  // Compute inbound backlinks for the active file. Recomputes when the
  // link index changes (any opened file's links update). The provider
  // wraps MDXViewer so any <Backlinks /> element in the doc renders the
  // up-to-date list. onOpen jumps to the source file.
  const backlinksValue = useMemo(() => {
    if (!file)
      return { links: [] as Backlink[], onOpen: undefined as undefined };
    const links = backlinksFor(file.id, file.name);
    return {
      links,
      shown: getHost().backlinksShown,
      onOpen: (fromFileId: string) => {
        void setActive(fromFileId);
      },
    };
    // linkIndex referenced so memo invalidates when it mutates.
  }, [file, backlinksFor, linkIndex, setActive]);

  // Scroll-to-line handler. When TaskPanel clicks a row,
  // library.openTaskLocation() bumps `scrollTarget`. If the target is
  // in the currently-displayed file, find the <li data-fv-task-line=N>
  // and scroll it into view + add a transient highlight class.
  //
  // Three real-world complications this guards against:
  //
  //   1. Cross-file clicks. The panel may point at a task in a file
  //      DIFFERENT from the active one. setActive runs instantly but
  //      content fetch (FSA handle, file:// URL, IDB, sourceUrl)
  //      resolves async. If we queried the DOM before new content
  //      mounted, we'd hit the OLD file's rendered tasks and highlight
  //      the wrong row. Now we also depend on `content` so the effect
  //      re-fires once the new file's markdown has arrived.
  //
  //   2. MDX render lag. Even after `content` is set, react-markdown +
  //      the components map need a tick or two to mount, and task
  //      context population happens inside MDXViewer. Element may not
  //      exist on the first query. We poll briefly (every 100ms up to
  //      2s) until either we find the element or give up quietly.
  //
  //   3. Repeat clicks on the same row. scrollTarget includes a `rev`
  //      counter so identity changes even when fileId+line don't —
  //      effect re-fires, scroll repeats.
  useEffect(() => {
    if (!scrollTarget || !active) return;
    if (!file || scrollTarget.fileId !== file.id) return;
    // A jump is used once: showing its file again later (a tab switch, a
    // window coming back) must not scroll and flash there again. A new click
    // makes a new target (its rev goes up), so it jumps again.
    if (usedTargets.has(scrollTarget)) return;
    // Critical gate: wait until the RENDERED content is actually from
    // the target file. After a file switch `content` is the previous
    // file's until the new one is read. contentFileId only updates when setContent() is
    // called with bytes for a specific file, so this check correctly
    // waits for the new file's markdown to mount.
    if (contentFileId !== scrollTarget.fileId) return;

    let cancelled = false;
    let flashTimer: number | null = null;
    let attempt = 0;
    const MAX_ATTEMPTS = 20; // ~2s total polling
    const POLL_MS = 100;

    const tryScroll = () => {
      if (cancelled) return;
      // Clear any previous flash highlights — if the user clicks a
      // different row while a flash is active, the stale highlight on
      // the OLD row shouldn't linger alongside the new one.
      document
        .querySelectorAll<HTMLElement>(".fv-task-flash")
        .forEach((n) => n.classList.remove("fv-task-flash"));
      const text = drawnRef.current ?? "";
      // The shown pane's box (main once held the only one).
      const root = document.querySelector("[data-fv-viewer-scroll]") ?? document;
      const inSource = (at: { line?: number; heading?: string }) => findSourceElement(root, at, text);
      // A long document drawn by section draws the task's part first.
      if (scrollTarget.kind === "task") drawTo(root, { line: scrollTarget.line });
      // The raw and GitHub views have no task rows, only source lines.
      const row =
        scrollTarget.kind === "task"
          ? root.querySelector<HTMLElement>(`[data-fv-task-line="${scrollTarget.line}"]`)
          : null;
      const at =
        scrollTarget.kind === "task"
          ? { line: scrollTarget.line + frontmatterLineOffset(text) }
          : scrollTarget;
      const el = row ?? inSource(at);
      if (el) {
        usedTargets.add(scrollTarget);
        // A jump the reader asked for: with the sides scrolling together, the other follows.
        el.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT, { bubbles: true }));
        // A line inside a block (a paragraph, a code block, a part of a big
        // file's raw view) is shown and marked itself; a task's row is the target.
        const part = row ? null : sourceLineRange(el, at, text);
        const unmark = revealSourceTarget(root instanceof HTMLElement ? root : null, el, part);
        flashTimer = window.setTimeout(unmark, 1500);
        return;
      }
      // A long document still being read has only its first part in the
      // page: look again once the whole file is read (whenRead answers false
      // at once when nothing is being read). Never the nearest block instead.
      void whenRead(root).then((waited) => {
        if (cancelled) return;
        if (waited) return tryScroll();
        attempt++;
        if (attempt < MAX_ATTEMPTS) window.setTimeout(tryScroll, POLL_MS);
      });
    };

    // First tick after the current render; then poll if needed.
    const initialTimer = window.setTimeout(tryScroll, 50);
    return () => {
      cancelled = true;
      window.clearTimeout(initialTimer);
      if (flashTimer) window.clearTimeout(flashTimer);
    };
  }, [scrollTarget, file, contentFileId, active]);

  // Stabilize refs passed to <MDXViewer>. Without memoization, `assets` is a
  // brand-new function every render and the `file` prop is a fresh object
  // literal every render — both land in MDXViewer's `components` useMemo
  // dependency array, which busts the memo every render. That in turn gives
  // MDXComponentsProvider a new value, which re-renders every consumer
  // (CodeBlock's shiki pass, Tabs, Callout, TaskItem, …) — visible as
  // rapid flicker on any doc with multiple fenced code blocks or tabs.
  // Kept per file (not only memoized), so a tab that comes back hands the
  // renderer the same objects and it can reuse the document it already made.
  const assets = useKept(`viewer-assets:${file?.id}`, [folder?.id, file?.id, file?.path, sessionRev], () => {
    const hostAssets = getHost().assets;
    if (hostAssets && file) return hostAssets(file);
    const dirHandle = folder?.id ? sessionHandles.getDir(folder.id) : null;
    return createFSAAssetResolver(dirHandle, file?.path ?? "");
  });
  const mdxFile = useKept(
    `viewer-file:${file?.id}`,
    [file?.id, file?.name, file?.ext, file?.path, file?.sourceUrl],
    () =>
      file
        ? {
            id: file.id,
            name: file.name,
            ext: file.ext,
            path: file.path,
            sourceUrl: file.sourceUrl,
          }
        : null,
  );

  const shownId = useRef<string | null>(null);
  const setShown = useContext(ShownDocument);
  useLayoutEffect(() => setShown(shownId.current));
  const show = (view: ReactElement, id: string | null = null): ReactElement => {
    shownId.current = id;
    return view;
  };

  if (!file) return show(active && skipped ? <SkippedFileView /> : <WelcomeView />);

  if (file.missing) {
    return show(
      <StateBlock>
        <FileX2 className="size-4" />
        <span>
          <b className="text-foreground font-medium">{file.path}</b> is not on
          disk any more. It opens here again when it comes back.
        </span>
      </StateBlock>,
    );
  }

  const Renderer = getRenderer(file.ext);
  if (!Renderer) {
    return show(
      <StateBlock>
        No renderer registered for <code>.{file.ext}</code>
      </StateBlock>,
    );
  }

  if (error) {
    return show(
      <StateBlock>
        <AlertCircle className="text-destructive size-4" />
        {error}
      </StateBlock>,
    );
  }

  // `content` can still be the previous file's. Drawn here it would show
  // another file's text under this tab, and its task boxes would write to
  // this file's storage. The old document goes at once, too: reading and
  // drawing a long file takes seconds.
  if (content === null || contentFileId !== file.id) {
    return show(<OpeningSign key={file.id} name={file.name} />);
  }

  // An empty file would draw a blank page. Said only where the host reports
  // file changes, so the text does come as soon as the file gets some.
  const drawn = unsaved ?? content;
  if (getHost().caps.liveReload && !drawn.trim()) {
    return show(
      <StateBlock>
        <FileText className="size-4" />
        <span>
          <b className="text-foreground font-medium">{file.path}</b> is empty. Its text shows here as soon as it has some.
        </span>
      </StateBlock>,
    );
  }

  // Each view is keyed by its file, so no component state carries over from
  // one document to the next.
  if (viewMode === "raw") {
    return show(
      <div key={file.id} ref={viewRef} className="px-6 pb-16 pt-4" data-fv-raw data-fv-file={file.id}>
        <RawView content={drawn} ext={file.ext} />
      </div>,
      file.id,
    );
  }

  const isJson = file.ext === "json" || file.ext === "jsonc";
  const isMarkdown =
    file.ext === "md" || file.ext === "mdx" || file.ext === "markdown";
  const rendererProps = {
    content: drawn,
    file: mdxFile!,
    storage: hostStorage,
    assets,
    ...(getHost().fileLinks && { fileLinks: getHost().fileLinks }),
    ...(isJson ? { options: jsonSettings } : {}),
  };

  // GitHub-flavored preview: plain GFM the way GitHub renders a .md in a repo.
  // Markdown files only — the mode is meaningless for json/csv/schema, which
  // fall through to their normal renderer below.
  if (viewMode === "github" && isMarkdown) {
    // github.css (~220KB incl. the bundled font) loads ON DEMAND here — never on
    // the default path — so sessions that never use GitHub preview don't pay for
    // it. GithubView gates first paint on the stylesheet so there's no unstyled
    // flash. `--fv-content-width` = the SEPARATE githubWidth setting (default
    // 902) so GitHub mode uses GitHub's column, independent of reading width.
    return show(<GithubView key={file.id} rendererProps={rendererProps} githubWidth={githubWidth} />, file.id);
  }

  // Bare JSON view drops the viewer padding too, so the tree is truly
  // full-bleed (the JSON viewer + Shell already hide their own chrome).
  const bareJson = isJson && jsonSettings?.bareView;

  // `data-toc` gates the TOC rendered inside `@filemark/mdx`. The package
  // renders the TOC unconditionally; toggling this attribute on the wrapper
  // lets the host show / hide it via CSS without the package needing to know
  // about host-level UI state.
  // `data-fv-file` names the drawn file, so a host that works on the page
  // (folds, the reading place) knows whose document it is.
  return show(
    <div
      key={file.id}
      ref={viewRef}
      className={bareJson ? "" : "px-6 pb-16 pt-8"}
      data-toc={tocOpen ? "open" : "closed"}
      data-fv-file={file.id}
    >
      <BacklinksProvider value={backlinksValue}>
        <Renderer {...rendererProps} />
      </BacklinksProvider>
    </div>,
    file.id,
  );
}

/**
 * GitHub-preview render, gated on the on-demand github.css load. Kept as its own
 * component so the CSS-ready hook can run (hooks can't be called from Viewer's
 * conditional return). Renders nothing until the stylesheet is injected —
 * GithubMarkdown paints correctly on its first frame, no unstyled flash.
 */
function GithubView({
  rendererProps,
  githubWidth,
}: {
  rendererProps: ViewerProps;
  githubWidth: number;
}) {
  const [ready, setReady] = useState(isGithubCssReady);
  useEffect(() => {
    let alive = true;
    void ensureGithubCss().then(() => {
      if (alive) setReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div
      className="pb-16 pt-8"
      data-fv-file={rendererProps.file.id}
      style={{ ["--fv-content-width" as string]: `${githubWidth}px` }}
    >
      {ready ? <GithubMarkdown {...rendererProps} /> : null}
    </div>
  );
}

const noUnsavedText = (): string | null => null;

function WelcomeView() {
  const tocOpen = useLibrary((s) => s.tocOpen);
  const { EmptyView } = getHost();
  if (EmptyView) return <EmptyView />;
  return (
    <div className="px-6 pb-16 pt-8" data-toc={tocOpen ? "open" : "closed"}>
      <MDXViewer
        content={WELCOME_DOC}
        file={{ id: "__welcome__", name: "welcome.md", ext: "md", path: "welcome.md" }}
        storage={hostStorage}
      />
    </div>
  );
}

/** Between the click on a file and its first text. The sign fades in after a
 *  moment, so a file that opens at once never flashes it, and by CSS alone, so
 *  it shows and turns while a long text is being drawn. */
function OpeningSign({ name }: { name: string }) {
  return (
    <div className="px-6 pt-8" data-fv-opening>
      <div className="fv-reading-sign animate-in fade-in fill-mode-both delay-150 duration-150" role="status">
        <span>
          <i className="fv-spinner" />
          Opening {name}…
        </span>
      </div>
    </div>
  );
}

function StateBlock({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-muted-foreground flex h-full items-center justify-center gap-2 p-12 text-sm">
      {children}
    </div>
  );
}

/** A file is refreshable if we can read its current on-disk content from
 *  here — through a live FSA folder handle, a loose-file FSA handle, or a
 *  file:// URL. */
export function fileIsRefreshable(
  file: { folderId?: string | null; id: string; sourceUrl?: string },
  handles: {
    getFile: (folderId: string, fileId: string) => unknown;
    getLoose: (fileId: string) => unknown;
  }
): boolean {
  if (file.folderId && handles.getFile(file.folderId, file.id)) return true;
  if (!file.folderId && handles.getLoose(file.id)) return true;
  if (file.sourceUrl && file.sourceUrl.startsWith("file://")) return true;
  return false;
}

async function readLatest(file: {
  folderId?: string | null;
  id: string;
  sourceUrl?: string;
}): Promise<string | null> {
  if (file.folderId) {
    const handle = sessionHandles.getFile(file.folderId, file.id);
    if (handle) return await readFileAsText(handle);
  }
  if (!file.folderId) {
    const looseHandle = sessionHandles.getLoose(file.id);
    if (looseHandle) return await readFileAsText(looseHandle);
  }
  if (file.sourceUrl && file.sourceUrl.startsWith("file://")) {
    const r = await fetch(file.sourceUrl);
    if (r.ok) return await r.text();
  }
  return null;
}

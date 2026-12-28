import { type AssetResolver, drawTo, type FileLinks, SCROLL_CLAIM_EVENT, SECTIONS_ATTR, sectionIds, type SectionIds } from "@filemark/core";
import { hasHeading, headingIds } from "@filemark/mdx";
import { fileExt } from "@/app/fs";
import { type LinkCell, linkCell, useLinkIndex } from "@/app/linkIndex";
import { useLibrary, type LibraryFile } from "@/app/store";
import type { FileAddress, OpenTarget } from "../../shared/contract";
import { linkBases, parseLink, type PathAnswer, pictureIn, ProjectLinks, type Resolution, wikilinkHref } from "../../shared/linkRules";
import { attempt, bridge } from "./bridge";
import { dirHandle } from "./handles";
import { addressOf, fileId, filesOnDisk, savedScroll } from "./library";
import { keepHistory, markPlace } from "./history";
import { keepLinkPreviews } from "./linkPreview";
import { keepProjectRead, MAX_READ_BYTES } from "./projectReader";
import { boxesTouched, pageOf, shownPages, type ShownPage } from "./reading/page";
import { picturesOfCopy } from "./github/state";
import { openBeside } from "./split";
import { useWindow } from "./windowState";
import "./links.css";

/**
 * Every link in the window, whatever component drew it. The rules are in
 * shared/linkRules.ts and are the same for the command line. This file only
 * does what a click or the page needs: open, choose, ask, and mark broken links.
 */

export const fileLinks: FileLinks = { wikilinkHref };

const BROKEN = "data-fv-broken";

/** The shown document's scroll box: with side by side, the active side's. */
export const VIEWER = "[data-fv-viewer-scroll]";
/** Set while a marking pass runs, so the page is searched once, not per link. */
let passRoot: HTMLElement | null = null;
/** The file of that document. */
let passFile: string | null = null;
const shownRoot = (): HTMLElement | null => passRoot ?? document.querySelector<HTMLElement>(VIEWER);
/** The element with this id in the shown document; the other side may have the
 *  same ids. A long document drawn by section draws the part that holds it first. */
const shownById = (id: string): HTMLElement | null => {
  const root = shownRoot();
  drawTo(root, { id });
  return root?.querySelector<HTMLElement>(`#${CSS.escape(id)}`) ?? null;
};
/** The ids of the parts of a long document not drawn yet, asked once per
 *  marking pass: drawing or searching the page per link made marking take
 *  minutes on a 5 MB file with every part drawn (BIG_FILES.md, Findings). */
let passIds: (SectionIds & { long: boolean }) | null = null;
/** Whether the shown document has this id, drawn or not; null while a long
 *  document is still read and its ids are not known yet. Draws nothing. */
const hasId = (id: string): boolean | null => {
  const root = shownRoot();
  const known = passIds ?? sectionIds(root);
  if (known.ids.has(id) || root?.querySelector(`#${CSS.escape(id)}`)) return true;
  return known.known ? false : null;
};

// ── The project's files, indexed for links ──────────────────────────────

let built: { files: Record<string, LibraryFile>; project: unknown; links: ProjectLinks } | null = null;

/** True when both have the same files. A file whose text changed moves no link. */
function sameFiles(a: Record<string, LibraryFile>, b: Record<string, LibraryFile>): boolean {
  if (a === b) return true;
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => id in b);
}

/** Built again when files come or go, or the folders change. */
function projectLinks(): ProjectLinks {
  const { files } = useLibrary.getState();
  const { project } = useWindow.getState();
  if (!built || built.project !== project || !sameFiles(built.files, files)) {
    built = { files, project, links: new ProjectLinks(project?.folders ?? [], filesOnDisk(), null) };
  }
  built.files = files;
  return built.links;
}

function activeAddress(): FileAddress | null {
  const { files, activeFileId } = useLibrary.getState();
  const file = activeFileId ? files[activeFileId] : undefined;
  return file?.folderId ? addressOf(file) : null;
}

// ── What main found on disk, for paths outside the window's files ───────

/** Kept while a fresher answer is on its way, so marks never blink. */
const answers = new Map<string, PathAnswer>();
const asking = new Set<string>();
const askKey = (paths: string[]): string => paths.join("\n");

async function ask(list: string[][]): Promise<void> {
  const fresh = list.filter((paths) => !asking.has(askKey(paths)));
  if (fresh.length === 0) return;
  fresh.forEach((paths) => asking.add(askKey(paths)));
  try {
    const found = await bridge.links({ cmd: "check", asks: fresh });
    fresh.forEach((paths, i) => answers.set(askKey(paths), found[i]!));
  } catch {
    /* the next change asks again */
  } finally {
    fresh.forEach((paths) => asking.delete(askKey(paths)));
  }
  markAll();
}

// ── Broken links ────────────────────────────────────────────────────────

const short = (path: string): string => path.replace(/^\/Users\/[^/]+/, "~");
const nothingAt = (looked: string): string => `Nothing is at ${short(looked)}`;

/** Null when the link works or can't be told yet. */
function brokenText(r: Resolution): string | null {
  if (r.kind === "missing") return nothingAt(r.looked);
  if (r.kind === "file" || r.kind === "here") return missingHeading(r);
  if (r.kind !== "ask") return null;
  const answer = answers.get(askKey(r.paths));
  return answer?.kind === "missing" ? nothingAt(answer.looked) : null;
}

// ── Headings a link names ───────────────────────────────────────────────

/** Heading ids of the project's documents, from the project's link data.
 *  A file not in here is not known yet, and its links are not marked. */
const headingsByFile = new Map<string, Set<string>>();
/** The shown document's own ids, for `#heading` links inside it. */
let own: { text: string; ids: Set<string> } = { text: "", ids: new Set() };

/** Null while the text of the shown file is not there yet. */
function ownIds(): Set<string> | null {
  const { liveSource, liveSourceId, activeFileId } = useLibrary.getState();
  if (!liveSourceId || liveSourceId !== activeFileId) return null;
  // Marking the other side's document, which shows another file.
  if (passFile && passFile !== liveSourceId) return null;
  // A long document drawn by section: its read has every id, so its text is
  // not scanned here (5 MB stopped the window for about 0.2 s; BIG_FILES.md,
  // Findings). Null until it is read; the page is marked again then.
  const root = shownRoot();
  if (passIds ? passIds.long : root?.querySelector(`[${SECTIONS_ATTR}]`)) {
    const known = passIds ?? sectionIds(root);
    return known.known ? known.ids : null;
  }
  if (own.text !== liveSource) own = { text: liveSource, ids: headingIds(liveSource) };
  return own.ids;
}

/** "No heading #x in guide.md", or null when it is there or not known yet. */
function missingHeading(r: Extract<Resolution, { kind: "file" | "here" }>): string | null {
  const heading = r.target.heading;
  if (!heading || r.target.line !== undefined) return null;
  if (r.kind === "here") {
    const ids = ownIds();
    // The source first: cheap. The page only for ids no heading has (a footnote,
    // an id set in HTML), as an id query is slow when both sides show the file.
    if (!ids || hasHeading(ids, heading) || hasId(heading) !== false) return null;
    return `No heading #${heading} in this file`;
  }
  const id = fileId(r.file);
  if (!MARKDOWN.has(fileExt(r.file.relPath))) return null;
  const ids = headingsByFile.get(id);
  if (!ids) {
    needProject();
    return null;
  }
  return hasHeading(ids, heading) ? null : `No heading #${heading} in ${r.file.relPath.slice(r.file.relPath.lastIndexOf("/") + 1)}`;
}

/** Opens a file at its top: its link names a heading it does not have. */
async function openAtTop(id: string, text: string): Promise<void> {
  const library = useLibrary.getState();
  if (library.activeFileId === id) {
    const scroller = shownRoot();
    scroller?.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
    if (scroller) scroller.scrollTop = 0;
  } else {
    savedScroll.save(id, 0);
    await library.setActive(id);
  }
  useWindow.getState().notify(`${text}. It is open at its top.`);
}

function mark(link: HTMLAnchorElement, from: FileAddress, unknown: string[][]): void {
  const r = projectLinks().resolve(link.getAttribute("href") ?? "", from);
  if (r.kind === "ask" && !answers.has(askKey(r.paths))) unknown.push(r.paths);
  // The file's text is not there yet (the other side just became active): keep
  // the mark it has; it is checked again once the text comes.
  if (r.kind === "here" && r.target.heading && !ownIds()) return;
  const text = brokenText(r);
  const was = link.getAttribute(BROKEN);
  if (text === was) return;
  if (text === null) {
    link.removeAttribute(BROKEN);
    if (link.title === was) link.removeAttribute("title");
  } else {
    link.setAttribute(BROKEN, text);
    if (!link.title || link.title === was) link.title = text;
  }
}

/** Marks every link of one shown document, read from the file the page says
 *  it shows, so a side that is not active is marked right too. */
function markPage(page: ShownPage, unknown: string[][]): void {
  const file = useLibrary.getState().files[page.fileId];
  if (!file?.folderId) return;
  const from = addressOf(file);
  passRoot = page.scroller;
  passFile = page.fileId;
  passIds = { ...sectionIds(page.root), long: page.root.querySelector(`[${SECTIONS_ATTR}]`) !== null };
  try {
    for (const link of page.root.querySelectorAll<HTMLAnchorElement>("a[href]")) mark(link, from, unknown);
  } finally {
    passRoot = null;
    passFile = null;
    passIds = null;
  }
}

/** Marks the links of these documents, every shown one when left out. In the
 *  same task as the change that drew them, so they never show unmarked first. */
function markAll(pages: ShownPage[] = shownPages()): void {
  const unknown: string[][] = [];
  for (const page of pages) markPage(page, unknown);
  if (unknown.length) void ask(unknown);
}

/** Paths outside the project may have changed too: ask about them again. */
function askAgain(): void {
  const from = activeAddress();
  const root = shownRoot();
  if (!from || !root) return;
  const list: string[][] = [];
  for (const link of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    const r = projectLinks().resolve(link.getAttribute("href") ?? "", from);
    if (r.kind === "ask") list.push(r.paths);
  }
  if (list.length) void ask(list);
}

// ── Clicks ──────────────────────────────────────────────────────────────

/** `background`: ⌘-click or middle click, the shown file stays.
 *  `target.beside`: ⌥⌘-click, it opens on the other side. */
async function openHere(file: FileAddress, target: OpenTarget, background: boolean): Promise<void> {
  const id = fileId(file);
  const library = useLibrary.getState();
  if (!library.files[id]) {
    useWindow.getState().notify(`Filemark does not show this kind of file in this project: ${file.relPath}. See Settings, Formats.`);
    return;
  }
  const { beside, ...place } = target;
  if (beside) return openBeside(id, place);
  if (!background) return library.openLocation(id, place);
  if (!library.openTabs.includes(id)) useLibrary.setState({ openTabs: [...library.openTabs, id] });
}

/** A folder without a README: opened in the sidebar. */
function showFolder(file: FileAddress): void {
  const s = useLibrary.getState();
  const sections = { ...s.sidebarSections, [`folder:${file.folderId}`]: true };
  const collapsed = { ...s.sidebarTreeCollapsed };
  const parts = file.relPath.split("/").filter(Boolean);
  for (let i = 1; i <= parts.length; i++) collapsed[parts.slice(0, i).join("/")] = false;
  s.setSidebarCollapseState(sections, collapsed);
  if (!s.sidebarOpen) s.toggleSidebar();
  requestAnimationFrame(() => {
    const prefix = `${file.folderId}:${file.relPath ? `${file.relPath}/` : ""}`;
    const row = [...document.querySelectorAll<HTMLElement>("[data-file-id]")].find((r) => r.dataset.fileId?.startsWith(prefix));
    row?.scrollIntoView({ block: "center", behavior: "smooth" });
  });
  const name = file.relPath || s.folders[file.folderId]?.name || "This folder";
  useWindow.getState().notify(`${name} has no README or index file. It is open in the sidebar.`);
}

function choose(files: FileAddress[], target: OpenTarget, background: boolean): void {
  const { folders } = useLibrary.getState();
  useWindow.getState().show({
    kind: "palette",
    page: {
      placeholder: "Several files have this name. Which one?",
      load: () =>
        files.map((file) => ({
          id: fileId(file),
          title: file.relPath,
          detail: folders[file.folderId]?.label ?? folders[file.folderId]?.name,
          run: () => openHere(file, target, background),
        })),
    },
  });
}

/** Asks main where a path outside the window's files goes, and goes there. */
async function follow(paths: string[], target: OpenTarget, background: boolean): Promise<void> {
  const found = await attempt(bridge.links({ cmd: "check", asks: [paths] }));
  const answer = found?.[0];
  if (!answer) return;
  answers.set(askKey(paths), answer);
  const notify = useWindow.getState().notify;
  const mine = useWindow.getState().project?.id;
  switch (answer.kind) {
    case "missing":
      markAll();
      return notify(nothingAt(answer.looked));
    case "other":
      // A document can never start a program: only Finder.
      await attempt(bridge.links({ cmd: "reveal", paths }));
      return notify(`Filemark can't show ${short(answer.path)}. It is shown in Finder.`);
    case "folder":
      if (answer.project?.id === mine && answer.file) return showFolder(answer.file);
      await attempt(bridge.links({ cmd: "reveal", paths }));
      return;
    case "file": {
      if (answer.project?.id === mine && answer.file && useLibrary.getState().files[fileId(answer.file)]) {
        return openHere(answer.file, target, background);
      }
      let addFolder = false;
      if (!answer.project) {
        const folder = answer.path.slice(0, answer.path.lastIndexOf("/")) || "/";
        if (!confirm(`This file is not in a project. Add its folder to this project?\n\n${short(folder)}`)) return;
        addFolder = true;
      }
      await attempt(bridge.links({ cmd: "open", paths, target, addFolder, background }));
    }
  }
}

function onClick(e: MouseEvent): void {
  if (e.type === "auxclick" && e.button !== 1) return;
  if (e.type === "click" && e.button !== 0) return;
  const link = (e.target as Element | null)?.closest?.("a[href]");
  const href = link?.getAttribute("href");
  if (!href) return;
  const from = activeAddress();
  const r: Resolution = from ? projectLinks().resolve(href, from) : linkWithoutFile(href);
  // ⌥⌘-click: on the other side of side by side.
  const beside = e.type === "click" && e.altKey && e.metaKey;
  const background = !beside && (e.metaKey || e.button === 1);
  if (r.kind === "ignore") return; // blob: downloads and the like
  e.preventDefault();
  // In-page anchors keep their own handlers (the table of contents scrolls itself).
  if (r.kind !== "here" || beside) e.stopPropagation();
  const target = (place: OpenTarget): OpenTarget => (beside ? { ...place, beside } : place);
  switch (r.kind) {
    case "web":
      return void attempt(bridge.openExternal(r.url));
    case "here": {
      if (beside && from) return void openBeside(fileId(from), r.target);
      // An element with that id first (headings, footnotes), else a heading by its text.
      const el = r.target.heading ? shownById(r.target.heading) : null;
      if (el) {
        markPlace();
        // Ends the restore of the last place, which would scroll back for a few seconds.
        el.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT, { bubbles: true }));
        el.scrollIntoView({ block: "start", behavior: "smooth" });
      }
      else if (from && (r.target.heading || r.target.line)) {
        const missing = missingHeading(r);
        if (missing) void openAtTop(fileId(from), missing);
        else void useLibrary.getState().openLocation(fileId(from), r.target);
      }
      return;
    }
    case "file": {
      const missing = background ? null : missingHeading(r);
      const known = !!useLibrary.getState().files[fileId(r.file)];
      if (missing && known && beside) {
        useWindow.getState().notify(`${missing}.`);
        return void openBeside(fileId(r.file));
      }
      if (missing && known) return void openAtTop(fileId(r.file), missing);
      return void openHere(r.file, target(r.target), background);
    }
    case "folder":
      return showFolder(r.file);
    case "choose":
      return choose(r.files, target(r.target), background);
    case "missing":
      return useWindow.getState().notify(nothingAt(r.looked));
    case "ask":
      return void follow(r.paths, target(r.target), background);
  }
}

/** Where a link of the shown document goes, when that is a file of this project. */
export function linkTarget(link: HTMLAnchorElement): { file: FileAddress; target: OpenTarget } | null {
  const from = activeAddress();
  if (!from) return null;
  const r = projectLinks().resolve(link.getAttribute("href") ?? "", from);
  return r.kind === "file" ? { file: r.file, target: r.target } : null;
}

/** Links outside a document (the start window, help): only web links work. */
function linkWithoutFile(href: string): Resolution {
  const link = parseLink(href);
  return link.kind === "web" ? link : { kind: "ignore" };
}

// ── Images ──────────────────────────────────────────────────────────────

/** A document's images: from any folder of the project, never from outside it. */
export function assetsFor(file: LibraryFile): AssetResolver {
  const cache = new Map<string, string | null>();
  return {
    async resolve(src) {
      if (/^(https?:|data:|blob:)/i.test(src)) return src;
      if (cache.has(src)) return cache.get(src)!;
      const links = projectLinks();
      const source = file.folderId ? links.sourceOf(addressOf(file)) : null;
      const link = parseLink(src);
      let url: string | null = null;
      if (source && link.kind === "path") {
        const places = linkBases(link.path, source).map((base) => pictureIn(links.folders, base));
        // The rest of its repository, when the folder is one of GitHub's.
        for (const at of [...places, ...picturesOfCopy(file, link.path)]) {
          if (!at?.relPath) continue;
          try {
            const handle = await dirHandle(at.folderId, "").getFileHandle(at.relPath);
            url = URL.createObjectURL(await handle.getFile());
            break;
          } catch {
            /* not there: try the next place */
          }
        }
      }
      cache.set(src, url);
      return url;
    },
  };
}

// ── Linked from ─────────────────────────────────────────────────────────

const MARKDOWN = new Set(["md", "mdx", "markdown"]);

/** Reads the whole project's link data from now on: a link needs it. */
let needProject = (): void => {};

/** `<Backlinks>` counts every document of the project, and a `#heading` link
 *  is checked against the heading ids of its file. So the project is read once
 *  a document shows backlinks or links to a heading in another file, and then
 *  kept up to date. */
function keepProjectLinks(): void {
  let needed = false;
  const index = useLinkIndex.getState();
  index.setResolver((fromId, found) => {
    const file = useLibrary.getState().files[fromId];
    if (!file?.folderId) return [];
    const from = addressOf(file);
    const links = projectLinks();
    return found.flatMap((f) => {
      const r = links.resolve(f.kind === "wiki" ? wikilinkHref(f.target) : f.href, from);
      return r.kind === "file" ? [{ fileId: fileId(r.file), line: f.line, display: f.label || null }] : [];
    });
  });
  const lookAgain = keepProjectRead({
    wanted: () => needed,
    include: (entry) => MARKDOWN.has(fileExt(entry.name)) && entry.size <= MAX_READ_BYTES && !!useLibrary.getState().files[fileId(entry)],
    prepare: (entry, text) => ({ cell: linkCell(fileId(entry), text, entry.name, entry.relPath), ids: headingIds(text) }),
    take: (read, removed) => {
      const cells = new Map<string, LinkCell>();
      for (const [id, { cell, ids }] of read) {
        cells.set(id, cell);
        headingsByFile.set(id, ids);
      }
      for (const id of removed) headingsByFile.delete(id);
      useLinkIndex.getState().indexFiles(cells, removed);
      markAll();
    },
  });
  needProject = () => {
    if (needed) return;
    needed = true;
    lookAgain();
  };
  useLibrary.subscribe((now, before) => {
    if (!sameFiles(now.files, before.files)) useLinkIndex.getState().reresolve();
    if (!needed && now.liveSource !== before.liveSource && /<Backlinks\b/.test(now.liveSource)) needProject();
  });
}

/** What a change must add or take away to matter for the marks: links, the
 *  elements `#x` links go to, or a whole document. Find marks, fold arrows and
 *  text do not. */
const MARKED = "a[href], h1, h2, h3, h4, h5, h6, [id], [data-fv-file]";
const touchesLinks = (record: MutationRecord): boolean =>
  record.type === "attributes" ||
  [...record.addedNodes, ...record.removedNodes].some((node) => node instanceof Element && (node.matches(MARKED) || node.querySelector(MARKED) !== null));

/** Changes in the documents: each touched one is marked again, nothing else.
 *  The palette, tooltips, tab strip and breadcrumbs touch no document box. */
function onChanges(records: MutationRecord[]): void {
  const boxes = boxesTouched(records.filter(touchesLinks));
  if (boxes.length === 0) return;
  markAll(boxes.map(pageOf).filter((page) => page !== null));
}

/** Starts link handling for the window. */
export function handleLinks(): void {
  document.addEventListener("click", onClick, true);
  document.addEventListener("auxclick", onClick, true);
  if (!useWindow.getState().project) return;
  keepHistory();
  keepLinkPreviews();
  new MutationObserver(onChanges).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  useLibrary.subscribe((now, before) => {
    if (now.files !== before.files) {
      markAll();
      askAgain();
    }
    // The shown file's text came or changed: its `#heading` links can be checked.
    if ((now.liveSourceId !== before.liveSourceId || now.liveSource !== before.liveSource) && now.liveSourceId === now.activeFileId) {
      markAll(shownPages().filter((page) => page.fileId === now.liveSourceId));
    }
  });
  window.addEventListener("focus", askAgain);
  keepProjectLinks();
}

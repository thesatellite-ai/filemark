import { drawTo, sectionHeadings, stillReading, whenRead, type BlockHeading } from "@filemark/core";
import { frontmatterLineOffset } from "@filemark/mdx";
import { anchorIndexOf, domLineRange, getBody, nearestHeading } from "@/app/notes/highlight";
import type { Note, NotesApi } from "@/app/notes";
import type { RevisionApi } from "@/app/revision";
import { useSettings } from "@/app/settings";
import { useShellUi } from "@/app/shellUi";
import { allOpenState, setAllOpen } from "@/app/shell/Sidebar";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH, activeView, useLibrary } from "@/app/store";
import type { FileAddress } from "../../../shared/contract";
import type { ContentWindowRequest, FoldAction, FoldInfo, NoteAction, NoteInfo, WindowView } from "../../../shared/requests/content";
import { addressOf, fileId } from "../library";
import { foldableHeadings, foldKeys, foldSections, foldsRead, isFolded, isKeyFolded } from "../reading/folds";
import { headingLevel, shownPage } from "../reading/page";
import { setSidebar, sidebarShown } from "../sidebar";
import { jumpStarted } from "../jumps";
import { boxOf, linesInSight, scrollSide, settled, shownOn, sideOf } from "../sideView";
import { activeSide, viewOf } from "../split";
import { RequestError, type Handlers } from "./handlers";

/** How long a change may take to show before the answer says so. */
const APPLY_TIMEOUT_MS = 3000;
/** Longest quote a note made from the command line takes from its line. */
const MAX_QUOTE = 200;

export const contentRequests: Handlers<ContentWindowRequest> = {
  "view.show": ({ other }) => viewNow(other),
  async "view.scroll"({ other, to }) {
    await scrollSide(sideOf(other), to);
    return null;
  },
  async "view.set"({ name, value }) {
    const s = useLibrary.getState();
    const on = value === "on";
    switch (name) {
      case "mode":
        // Each file has its own view: with none shown there is nothing to change.
        if (!s.activeFileId || !s.files[s.activeFileId]) throw new RequestError("invalid", "No document is shown, and each file has its own view. Open one first: filemark open FILE");
        s.setViewMode(value as WindowView["mode"]);
        break;
      case "sidebar":
        setSidebar(on);
        break;
      case "contents":
        if (s.tocOpen !== on) s.toggleToc();
        break;
      case "tasks":
        s.setTasksOpen(on);
        break;
      case "notes":
        if (s.notesOpen !== on) s.toggleNotesPanel();
        break;
      case "reading":
        if (s.readingMode !== on) s.toggleReadingMode();
        break;
      case "bars":
        // The bars are hidden while "Hide all bars" is on.
        if (s.fullscreen === on) s.toggleFullscreen();
        break;
      case "breadcrumbs":
        // The Settings page's row: every window follows.
        await useSettings.getState().patch({ breadcrumbs: on });
        break;
      case "folders":
        setAllOpen(value === "expanded");
        break;
      case "starred-list":
        s.setSidebarSection("starred", on);
        break;
      case "recent-list":
        s.setSidebarSection("recent", on);
        break;
      case "sidebar-width": {
        const width = Number(value);
        if (!Number.isInteger(width) || width < SIDEBAR_MIN_WIDTH || width > SIDEBAR_MAX_WIDTH) {
          throw new RequestError("invalid", `The sidebar can be ${SIDEBAR_MIN_WIDTH} to ${SIDEBAR_MAX_WIDTH} points wide, not "${value}".`);
        }
        s.setSidebarWidth(width);
        break;
      }
      case "history": {
        const revision = revisionApi();
        if (!revision.tracked && on) {
          throw new RequestError("invalid", "Revisions are off for the shown file, so it has no history panel. Turn them on: filemark revision on FILE");
        }
        if (revision.panelOpen !== on) revision.togglePanel();
        await until(() => revisionApi().panelOpen === on);
        break;
      }
    }
    await settle();
    return viewNow();
  },
  note: ({ file, action }) => noteAction(file, action),
  fold: ({ file, action }) => foldAction(file, action),
  async "revision.reload"({ file }) {
    if (useLibrary.getState().activeFileId === fileId(file)) await revisionApi().reload();
    return null;
  },
  async "revision.view"({ file, revision }) {
    shown(file, "Only the file the window shows can show an old revision.");
    const api = revisionApi();
    if (revision === null) {
      api.exitPreview();
      await until(() => revisionApi().preview === null);
    } else {
      // The command line saved it a moment ago; make sure this view has it.
      await api.reload();
      if (!revisionApi().revisions.some((r) => r.id === revision)) throw new RequestError("not_found", `The window has no revision "${revision}".`);
      revisionApi().previewRevision(revision);
      await until(() => revisionApi().preview?.id === revision);
    }
    await settle();
    return null;
  },
};

/** What the window shows, for one side: its file, view and the lines in
 *  sight (once it has stopped scrolling); the rest is the window's. */
async function viewNow(other?: boolean): Promise<WindowView> {
  // Right after open FILE:LINE the file may still be loading: answer once it has jumped.
  await jumpStarted();
  const which = sideOf(other);
  const s = useLibrary.getState();
  const id = shownOn(which);
  const shown = id ? s.files[id] : undefined;
  const revision = useShellUi.getState().revision;
  const box = boxOf(which);
  if (box) await settled(box);
  const lines = await linesInSight(which);
  return {
    side: which,
    file: shown ? addressOf(shown) : null,
    mode: viewOf(which),
    sidebar: sidebarShown(),
    contents: s.tocOpen,
    tasks: s.tasksOpen,
    notes: s.notesOpen,
    history: revision?.panelOpen ?? false,
    reading: s.readingMode,
    bars: !s.fullscreen,
    breadcrumbs: useSettings.getState().settings.breadcrumbs,
    folders: foldersState(),
    starredList: s.sidebarSections.starred ?? true,
    recentList: s.sidebarSections.recent ?? true,
    sidebarWidth: s.sidebarWidth,
    line: lines?.first ?? null,
    lastLine: lines?.last ?? null,
    revision: which === activeSide() ? shownRevision(revision) : null,
    loading: stillReading(box),
  };
}

/** The previewed revision's number, as the history panel labels it. */
function shownRevision(revision: RevisionApi | null): number | null {
  const at = revision?.preview ? revision.revisions.findIndex((r) => r.id === revision.preview!.id) : -1;
  return at < 0 ? null : at + 1;
}

/** Compares the sidebar with what "Expand all" and "Collapse all" would make it. */
function foldersState(): WindowView["folders"] {
  const { sidebarSections, sidebarTreeCollapsed } = useLibrary.getState();
  const matches = (open: boolean): boolean => {
    const want = allOpenState(open);
    // A missing key means open, as in the sidebar.
    return (
      Object.entries(want.sections).every(([k, v]) => (sidebarSections[k] ?? true) === v) &&
      Object.entries(want.collapsed).every(([k, v]) => (sidebarTreeCollapsed[k] ?? false) === v)
    );
  };
  return matches(true) ? "expanded" : matches(false) ? "collapsed" : "mixed";
}

/** The text of the shown file, as the viewer has it. */
function shownSource(): string {
  const s = useLibrary.getState();
  return s.liveSourceId === s.activeFileId ? s.liveSource : "";
}

/** Lines in the rendered view carry their source line; the first one below the
 *  top of the scrolling area is the one in sight. */

async function noteAction(file: FileAddress, action: NoteAction): Promise<unknown> {
  shown(file, "Notes are kept only for the file the window shows.");
  await until(() => notesApi().ready());
  const notes = notesApi();
  switch (action.do) {
    case "list":
      return notes.notes.map(noteInfo);
    case "export":
      return { text: notes.notes.length ? notes.buildExport() : "" };
    case "clear": {
      const removed = notes.notes.length;
      notes.clear();
      await until(() => notesApi().notes.length === 0);
      return { removed };
    }
    case "add": {
      const id = notes.add(await anchorAt(action.line));
      await until(() => notesApi().notes.some((n) => n.id === id));
      notesApi().update(id, action.text);
      await until(() => notesApi().notes.find((n) => n.id === id)?.text === action.text);
      return noteById(id);
    }
    case "edit": {
      const { id } = numbered(action.note);
      notes.update(id, action.text);
      await until(() => notesApi().notes.find((n) => n.id === id)?.text === action.text);
      return noteById(id);
    }
    case "remove": {
      const note = numbered(action.note);
      notes.remove(note.id);
      await until(() => !notesApi().notes.some((n) => n.id === note.id));
      return noteInfo(note, action.note - 1);
    }
  }
}

async function foldAction(file: FileAddress, action: FoldAction): Promise<FoldInfo[]> {
  shown(file, "Sections are folded only in the file the window shows.");
  if (activeView(useLibrary.getState()) === "raw") {
    throw new RequestError("invalid", "The raw view has no sections to fold. Switch to the rendered view: filemark view set mode rendered");
  }
  const id = fileId(file);
  await until(() => shownPage()?.fileId === id);
  await foldsRead(id);
  // A long document drawn by section: every section, drawn or not, once the
  // whole file is read.
  const page = shownPage();
  if (page?.body && sectionHeadings(page.body)) {
    await whenRead(page.body);
    const read = sectionHeadings(page.body);
    if (read?.known) {
      const all = read.headings.filter((h) => h.hasSection);
      if (action.do !== "list") {
        const named = action.sections.length ? action.sections.map((word) => sectionNamed(all, word)) : all;
        foldKeys(page, named.map((h) => h.key), action.do === "close");
      }
      return all.map((h, i) => ({ number: i + 1, level: h.level, heading: h.text, folded: isKeyFolded(id, h.key) }));
    }
  }
  if (action.do !== "list") {
    const all = foldableHeadings();
    foldSections(action.sections.length ? action.sections.map((word) => sectionNamed(all, word)) : all, action.do === "close");
  }
  return foldableHeadings().map((h, i) => ({ number: i + 1, level: headingLevel(h), heading: (h.textContent ?? "").trim(), folded: isFolded(h) }));
}

/** A section by its number in fold list, its heading or its link name. */
function sectionNamed<T extends HTMLElement | BlockHeading>(all: T[], word: string): T {
  const wanted = word.trim().toLowerCase();
  const idOf = (h: T): string => (h instanceof HTMLElement ? h.id : h.key);
  const textOf = (h: T): string => (h instanceof HTMLElement ? (h.textContent ?? "") : h.text).trim().toLowerCase();
  const found = /^\d+$/.test(wanted) ? all[Number(wanted) - 1] : all.find((h) => idOf(h) === word || textOf(h) === wanted);
  if (!found) {
    const known = all.length ? `Its sections are 1 to ${all.length}.` : "It has no sections to fold.";
    throw new RequestError("not_found", `There is no section "${word}". ${known} See them: filemark fold list FILE`);
  }
  return found;
}

/**
 * What the notes layer records for a selection, here for the whole of the
 * smallest piece of text that a line of the file belongs to.
 */
async function anchorAt(line: number): Promise<Parameters<NotesApi["add"]>[0]> {
  const body = getBody();
  if (activeView(useLibrary.getState()) !== "rendered" || !body) {
    throw new RequestError("invalid", "Notes can be added only in the rendered view. Switch to it: filemark view set mode rendered");
  }
  const offset = frontmatterLineOffset(shownSource());
  const at = line - offset;
  // A long document drawn by section draws the part with the line first;
  // past the first part of one still being read, once the read is done.
  if (!drawTo(body, { line: at }) && (await whenRead(body))) drawTo(body, { line: at });
  let best: { el: HTMLElement; span: number } | null = null;
  for (const el of body.querySelectorAll<HTMLElement>("[data-line]")) {
    const start = Number(el.dataset.line);
    const end = Number(el.dataset.lineEnd ?? start);
    // The later one wins a tie: it sits inside the earlier one.
    if (start <= at && at <= end && (!best || end - start <= best.span)) best = { el, span: end - start };
  }
  const text = best ? readableText(best.el) : "";
  if (!best || !text.trim()) {
    throw new RequestError("not_found", `Line ${line} has no text a note can point at (it may be empty, or part of the front matter). Pick a line with text.`);
  }
  const range = document.createRange();
  range.selectNodeContents(best.el);
  return {
    quote: shorten(text.trimEnd()),
    heading: nearestHeading(body, range),
    line: domLineRange(range, offset),
    anchorIndex: anchorIndexOf(body, range),
  };
}

/**
 * The text of a block as it reads. Badges (a task's priority, its owner) are
 * boxes of their own with no space around them in the page text, so a space
 * goes between them and the words. The window finds the note's place again
 * with or without the spaces.
 */
function readableText(block: Element): string {
  /** The nearest box a text sits in: an element that is not plain inline text. */
  const boxOf = (node: Node): Element => {
    let el = node.parentElement;
    while (el && el !== block && getComputedStyle(el).display === "inline") el = el.parentElement;
    return el ?? block;
  };
  let text = "";
  let lastBox: Element | null = null;
  const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const piece = node.textContent ?? "";
    if (!piece) continue;
    const box = boxOf(node);
    if (lastBox && box !== lastBox && !/\s$/.test(text) && !/^\s/.test(piece)) text += " ";
    text += piece;
    lastBox = box;
  }
  return text;
}

/** Long text is cut at a word, so the quote still finds its place. */
function shorten(text: string): string {
  if (text.length <= MAX_QUOTE) return text;
  const cut = text.lastIndexOf(" ", MAX_QUOTE);
  return text.slice(0, cut > MAX_QUOTE / 2 ? cut : MAX_QUOTE);
}

function numbered(number: number): Note {
  const list = notesApi().notes;
  const note = list[number - 1];
  if (!note) {
    const known = list.length ? `It has notes 1 to ${list.length}.` : "It has no notes.";
    throw new RequestError("not_found", `There is no note ${number}. ${known} See them: filemark note list FILE`);
  }
  return note;
}

function noteById(id: string): NoteInfo {
  const list = notesApi().notes;
  const index = list.findIndex((n) => n.id === id);
  return noteInfo(list[index]!, index);
}

function noteInfo(note: Note, index: number): NoteInfo {
  // The notes layer keeps lines as the window shows them: "12" or "12–15".
  const [line, lineEnd = line] = note.line ? note.line.split("–").map(Number) : [];
  return { number: index + 1, line: line ?? null, lineEnd: lineEnd ?? null, heading: note.heading, quote: note.quote, text: note.text };
}

function shown(file: FileAddress, why: string): void {
  if (useLibrary.getState().activeFileId !== fileId(file)) {
    throw new RequestError("invalid", `${why} The window shows another file. Show it first: filemark open FILE --background`);
  }
}

function notesApi(): NotesApi {
  const api = useShellUi.getState().notes;
  if (!api) throw new RequestError("internal", "The window has not finished loading. Try again.");
  return api;
}

function revisionApi(): RevisionApi {
  const api = useShellUi.getState().revision;
  if (!api) throw new RequestError("internal", "The window has not finished loading. Try again.");
  return api;
}

/** Notes and revisions live in React state: a change shows once it rendered. */
async function until(done: () => boolean): Promise<void> {
  const end = Date.now() + APPLY_TIMEOUT_MS;
  while (!done()) {
    if (Date.now() > end) throw new RequestError("internal", "The window did not apply the change in time.");
    await new Promise((resolve) => setTimeout(resolve, 16));
  }
}

/** React draws a store change before the next task runs; this waits for it. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

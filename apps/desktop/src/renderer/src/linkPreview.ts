import { documentAnchors, hasHeading } from "@filemark/mdx";
import { useLibrary } from "@/app/store";
import type { OpenTarget } from "../../shared/contract";
import type { Command } from "./commands";
import { bridge } from "./bridge";
import { fileId } from "./library";
import { linkTarget, VIEWER } from "./links";
import { MAX_READ_BYTES } from "./projectReader";

/**
 * Hover preview: resting on a link to a file of the project shows the start of
 * that file, or the section the link names. ⌥F12 keeps it open, Esc closes it.
 * With the keyboard: Tab to a link, ⌥F12 shows the preview and moves the focus
 * into it (arrow keys scroll it), Esc or Tab closes it and the focus goes back
 * to the link.
 *
 * Only text is shown, put in with textContent: nothing in the file can run or
 * load anything. Scrolling hides an open preview and waits a moment before the
 * next one, so it costs nothing while you scroll. Until it is kept open, the
 * pointer goes through it, so it never covers the links under it.
 */

const REST_MS = 500;
/** After a scroll, a link that moved under the pointer is not a rest. */
const SCROLL_QUIET_MS = 300;
/** A short grace after the pointer leaves the link. */
const LEAVE_MS = 150;
const MAX_LINES = 24;
const MAX_CHARS = 2400;

let box: HTMLDivElement | null = null;
/** The link the preview is for, or will be once the rest is over. */
let link: HTMLAnchorElement | null = null;
let pinned = false;
/** Where the focus goes back when a kept preview closes. */
let back: HTMLAnchorElement | null = null;
/** Links of the shown document; with side by side, of the active side. */
const LINKS = `${VIEWER} a[href]`;
let restTimer = 0;
let leaveTimer = 0;
let scrolledAt = 0;
/** Bumped on every show and hide, so a late read draws nothing. */
let turn = 0;

/** The line of a file, as the preview draws it: markup marks dropped. */
function plain(line: string): string {
  return line
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\\?\|([^\]]+))?\]\]/g, (_, target: string, label?: string) => label ?? target)
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(\*\*|__|`)/g, "");
}

interface Section {
  lines: string[];
  /** A note above the text, as when the heading is not in the file. */
  note: string | null;
}

/** The part of a document a link points at: its heading to the next heading
 *  of the same or a higher level, a line on, or the start. */
export function sectionOf(text: string, target: OpenTarget): Section {
  const lines = text.split(/\r?\n/);
  const anchors = documentAnchors(text);
  let first = 0;
  if (/^---\s*$/.test(lines[0] ?? "")) first = Math.max(0, lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l)) + 1);
  let from = first;
  let to = lines.length;
  let note: string | null = null;
  if (target.line !== undefined) from = Math.min(Math.max(target.line - 1, first), lines.length);
  else if (target.heading) {
    const heading = target.heading;
    const at = anchors.find((a) => hasHeading(new Set(a.ids), heading));
    if (!at) note = `No heading #${heading} in this file. Its start:`;
    else {
      from = at.line - 1;
      const next = at.level > 0 ? anchors.find((a) => a.line > at.line && a.level > 0 && a.level <= at.level) : undefined;
      if (next) to = next.line - 1;
    }
  }
  const out: string[] = [];
  let chars = 0;
  for (let i = from; i < to && out.length < MAX_LINES && chars < MAX_CHARS; i++) {
    const line = lines[i]!;
    // A component on a line of its own (<Backlinks />) shows nothing.
    if (/^\s*<\/?[A-Z][^>]*>\s*$/.test(line)) continue;
    if (line.trim() === "" && (out.length === 0 || out.at(-1) === "")) continue;
    out.push(line);
    chars += line.length;
  }
  return { lines: out, note };
}

function draw(title: string, section: Section): HTMLDivElement {
  box ??= document.createElement("div");
  box.className = "bg-popover text-popover-foreground pointer-events-none fixed z-50 max-h-72 w-[28rem] max-w-[calc(100vw-2rem)] overflow-auto rounded-md border p-3 text-[12.5px] leading-snug shadow-lg";
  box.setAttribute("role", "tooltip");
  box.removeAttribute("aria-label");
  box.removeAttribute("tabindex");
  box.dataset.fvLinkPreview = "";
  box.replaceChildren();
  const head = document.createElement("div");
  head.className = "text-muted-foreground mb-2 truncate text-[11px] font-medium";
  head.textContent = title;
  box.append(head);
  if (section.note) {
    const note = document.createElement("div");
    note.className = "text-destructive mb-2 text-[11px]";
    note.textContent = section.note;
    box.append(note);
  }
  let code = false;
  for (const line of section.lines) {
    const row = document.createElement("div");
    if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
      code = !code;
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (code) {
      row.className = "bg-muted whitespace-pre px-1 font-mono text-[11.5px]";
      row.textContent = line || " ";
    } else if (heading) {
      row.className = "mt-1 font-semibold";
      row.textContent = plain(heading[1]!.replace(/\s+#+\s*$/, ""));
    } else {
      row.className = line.trim() ? "whitespace-pre-wrap" : "h-2";
      row.textContent = plain(line);
    }
    box.append(row);
  }
  if (section.lines.length === 0) {
    const empty = document.createElement("div");
    empty.className = "text-muted-foreground";
    empty.textContent = "Empty";
    box.append(empty);
  }
  return box;
}

/** Below the link, or above it when there is no room below. */
function place(el: HTMLDivElement, at: HTMLElement): void {
  const r = at.getBoundingClientRect();
  const left = Math.min(Math.max(8, r.left), window.innerWidth - el.offsetWidth - 8);
  const below = r.bottom + 6;
  const top = below + el.offsetHeight > window.innerHeight - 8 ? Math.max(8, r.top - 6 - el.offsetHeight) : below;
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

/** Reads the linked file and shows the preview, if the link goes to one. */
async function show(a: HTMLAnchorElement): Promise<void> {
  const r = linkTarget(a);
  if (!r) return;
  const id = fileId(r.file);
  const file = useLibrary.getState().files[id];
  if (!file || file.size > MAX_READ_BYTES || !/\.(md|mdx|markdown)$/i.test(file.name)) return;
  const mine = ++turn;
  let text: string;
  try {
    text = new TextDecoder().decode(await bridge.readFile(r.file));
  } catch {
    return;
  }
  if (mine !== turn || link !== a || !a.isConnected) return;
  const where = r.target.heading ? ` #${r.target.heading}` : r.target.line !== undefined ? `:${r.target.line}` : "";
  const el = draw(file.path + where, sectionOf(text, r.target));
  if (!el.isConnected) document.body.append(el);
  place(el, a);
}

function hide(): void {
  turn++;
  pinned = false;
  window.clearTimeout(restTimer);
  const hadFocus = !!box?.contains(document.activeElement);
  box?.remove();
  link = null;
  const to = back;
  back = null;
  // The focus was in the preview: it goes back to its link, not to the page start.
  if (hadFocus && to?.isConnected) to.focus({ preventScroll: true });
}

const isShown = (): boolean => !!box?.isConnected;

function onOver(e: MouseEvent): void {
  if (pinned) return;
  const a = (e.target as Element | null)?.closest?.<HTMLAnchorElement>(LINKS);
  if (a === link) window.clearTimeout(leaveTimer);
  if (!a || a === link) return;
  window.clearTimeout(restTimer);
  if (isShown()) hide();
  link = a;
  if (performance.now() - scrolledAt < SCROLL_QUIET_MS) return;
  restTimer = window.setTimeout(() => void show(a), REST_MS);
}

function onOut(e: MouseEvent): void {
  if (pinned || !link) return;
  const to = e.relatedTarget as Node | null;
  if (to && link.contains(to)) return;
  window.clearTimeout(restTimer);
  window.clearTimeout(leaveTimer);
  leaveTimer = window.setTimeout(() => {
    if (!pinned) hide();
  }, LEAVE_MS);
}

function onScroll(e: Event): void {
  if (box?.contains(e.target as Node)) return;
  scrolledAt = performance.now();
  if (!pinned && (link || isShown())) hide();
}

function onKey(e: KeyboardEvent): void {
  if (!isShown()) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    hide();
  } else if (e.key === "Tab" && box?.contains(document.activeElement)) {
    // Closes, and Tab goes on from the link: to the next link, or back with Shift.
    hide();
  }
}

function onDown(e: MouseEvent): void {
  if (pinned && !box?.contains(e.target as Node)) hide();
}

/** The link reached with the keyboard. A clicked link has the focus too, but
 *  then the pointer is what counts. */
function focusedLink(): HTMLAnchorElement | null {
  const a = document.activeElement?.closest?.<HTMLAnchorElement>(LINKS) ?? null;
  return a?.matches(":focus-visible") ? a : null;
}

/** ⌥F12: keeps the preview open, or shows it for the link with the keyboard
 *  focus or under the pointer. */
async function keepOpen(): Promise<void> {
  const focused = focusedLink();
  if (isShown() && (!focused || focused === link)) return pin(focused);
  const a = focused ?? link;
  if (!a) return;
  if (isShown()) hide();
  window.clearTimeout(restTimer);
  link = a;
  await show(a);
  if (isShown()) pin(focused);
}

/** Kept open: it now takes the pointer, so its text can be scrolled and
 *  selected. Opened from a focused link, it takes the focus too. */
function pin(focused: HTMLAnchorElement | null): void {
  pinned = true;
  if (!box) return;
  box.classList.remove("pointer-events-none");
  if (!focused) return;
  back = focused;
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", `Preview of ${box.firstElementChild?.textContent ?? "the link"}. Esc closes it.`);
  box.tabIndex = -1;
  box.focus({ preventScroll: true });
}

const canKeep = (): boolean => isShown() || !!link || !!focusedLink();

export const LINK_PREVIEW_COMMANDS: Command[] = [
  {
    id: "keep-link-preview",
    title: "Keep link preview open",
    group: "View",
    keywords: ["hover", "peek", "link"],
    codes: ["Alt+F12"],
    listed: false,
    when: canKeep,
    run: () => void keepOpen(),
  },
];

/** Starts hover previews for the window's links. */
export function keepLinkPreviews(): void {
  document.addEventListener("mouseover", onOver, { passive: true });
  document.addEventListener("mouseout", onOut, { passive: true });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("mousedown", onDown, true);
  // A file switch draws another document: an open preview no longer fits it.
  useLibrary.subscribe((now, before) => {
    if (now.activeFileId !== before.activeFileId) hide();
  });
}

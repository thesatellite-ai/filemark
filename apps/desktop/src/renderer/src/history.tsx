import { drawTo, SCROLL_CLAIM_EVENT } from "@filemark/core";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import type { PaneSide, Split } from "../../shared/contract";
import { MENU_COMMANDS as MENU } from "../../shared/menuCommands";
import { commandById, runCommand, titleOf, type Command } from "./commands";
import { appViewOfId } from "../../shared/pages";
import { useGroups } from "./groupState";
import { keysOf } from "./keys";
import { savedScroll } from "./library";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { activeSide, isSwapping, useSplit } from "./split";
import { moveId, type AddressMove } from "../../shared/rekey";

/**
 * Back and Forward: the places you were, file and scroll position, whatever
 * took you there (a link, search, a tab, the command line). Each tab group has
 * its own list, and with side by side each side has one. Kept while the
 * window is open, a reload included.
 */

interface Place {
  fileId: string;
  /** Where it was scrolled when you left it; null while you are there. */
  top: number | null;
  /** When you came, so a jump made with the same step is not a second place. */
  since: number;
}

interface History {
  places: Place[];
  at: number;
}

const KEY = "history";
const MAX = 50;
/** openLocation shows the file first and scrolls a moment later: one step. */
const SAME_STEP_MS = 500;

const histories = new Map<string, History>(Object.entries(read()));
/** Bumped on every change, so the buttons draw again. */
const useHistoryRev = create<{ rev: number }>(() => ({ rev: 0 }));
/** True while Back or Forward moves, or another group is shown. */
let moving = false;

function read(): Record<string, History> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Record<string, History>;
  } catch {
    return {};
  }
}

function changed(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(histories)));
  } catch {
    /* kept in memory only */
  }
  useHistoryRev.setState((s) => ({ rev: s.rev + 1 }));
}

/** The right side's list; the left side, or one pane, uses the group's own. */
const RIGHT = ":right";
const keyOf = (group: string, side: PaneSide): string => (side === "right" ? `${group}${RIGHT}` : group);
const groupOfKey = (key: string): string => (key.endsWith(RIGHT) ? key.slice(0, -RIGHT.length) : key);

function historyOf(group = useGroups.getState().current, side = activeSide()): History {
  const key = keyOf(group, side);
  let h = histories.get(key);
  if (!h) histories.set(key, (h = { places: [], at: -1 }));
  return h;
}

const topOf = (fileId: string): number => savedScroll.load(fileId) ?? 0;

/** Notes where you are on the place you leave. */
function leave(h: History, fileId: string | null): void {
  const here = h.places[h.at];
  if (fileId && here?.fileId === fileId) here.top = topOf(fileId);
}

/** A new place after the present one; what was ahead is dropped. */
function arrive(h: History, fileId: string): void {
  h.places.splice(h.at + 1);
  h.places.push({ fileId, top: null, since: Date.now() });
  h.places.splice(0, h.places.length - MAX);
  h.at = h.places.length - 1;
  changed();
}

/** The active file changed: a step, unless Back/Forward or a group switch made it. */
function onActive(from: string | null, to: string | null): void {
  const h = historyOf();
  if (moving || isSwapping()) {
    // Another group or the other side came: its list starts at what it shows.
    if (to && h.places[h.at]?.fileId !== to) arrive(h, to);
    return;
  }
  if (from && h.places[h.at]?.fileId !== from) arrive(h, from);
  leave(h, from);
  // The same file again (the window restored its tabs) is no new place.
  if (to && h.places[h.at]?.fileId !== to) arrive(h, to);
}

/** Before a jump inside the shown file (a heading, a line): the present place
 *  is kept, so Back returns to it. */
export function markPlace(): void {
  const { activeFileId } = useLibrary.getState();
  if (!activeFileId || moving) return;
  const h = historyOf();
  const here = h.places[h.at];
  if (here?.fileId === activeFileId && Date.now() - here.since < SAME_STEP_MS) return;
  if (here?.fileId !== activeFileId) arrive(h, activeFileId);
  leave(h, activeFileId);
  arrive(h, activeFileId);
}

/** The place `step` away that can still be shown: files deleted on disk are skipped. */
function target(step: 1 | -1): number | null {
  const h = historyOf();
  const { files } = useLibrary.getState();
  // An open tab of a deleted file stays in the library, marked missing.
  const shows = (id: string): boolean => (files[id] !== undefined && !files[id].missing) || appViewOfId(id) !== null;
  for (let i = h.at + step; i >= 0 && i < h.places.length; i += step) if (shows(h.places[i]!.fileId)) return i;
  return null;
}

export const canGo = (step: 1 | -1): boolean => target(step) !== null;

/** Goes back (-1) or forward (1). False when there is nowhere to go. */
export async function go(step: 1 | -1): Promise<boolean> {
  const i = target(step);
  if (i === null) return false;
  const h = historyOf();
  const library = useLibrary.getState();
  leave(h, library.activeFileId);
  const place = h.places[i]!;
  h.at = i;
  changed();
  moving = true;
  try {
    if (place.fileId !== library.activeFileId) {
      // Put back before the file shows: the viewer starts there, no jump.
      if (place.top !== null) savedScroll.save(place.fileId, place.top);
      // An old jump into that file would run again when it shows.
      if (library.scrollTarget?.fileId === place.fileId) useLibrary.setState({ scrollTarget: null });
      await library.setActive(place.fileId); // a closed tab opens again
    } else if (place.top !== null) {
      const scroller = document.querySelector<HTMLElement>("[data-fv-viewer-scroll]");
      scroller?.dispatchEvent(new CustomEvent(SCROLL_CLAIM_EVENT));
      // A long document drawn by section draws the part there first.
      drawTo(scroller, { top: place.top });
      if (scroller) scroller.scrollTop = place.top;
    }
  } finally {
    moving = false;
  }
  place.top = null;
  return true;
}

export const HISTORY_COMMANDS: Command[] = [
  { ...MENU.back, group: "File", keywords: ["previous", "history", "return"], repeats: true, when: () => canGo(-1), run: () => void go(-1) },
  { ...MENU.forward, group: "File", keywords: ["next", "history"], repeats: true, when: () => canGo(1), run: () => void go(1) },
];

function HistoryButton({ id, step }: { id: string; step: 1 | -1 }) {
  const command = commandById(id)!;
  const keys = keysOf(command);
  const title = `${titleOf(command)}${keys.length ? ` (${keys[0]})` : ""}`;
  const Icon = step < 0 ? ArrowLeft : ArrowRight;
  return (
    <Button variant="ghost" size="sm" className="size-7 p-0" title={title} aria-label={title} disabled={!canGo(step)} onClick={() => void runCommand(command)}>
      <Icon className="size-4" />
    </Button>
  );
}

/** The project switcher, then Back and Forward once there is somewhere to go. */
export function StartWithHistory() {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <ProjectSwitcher />
      <HistoryButtons />
    </span>
  );
}

/** Two small buttons, shown once there is somewhere to go. */
function HistoryButtons() {
  useHistoryRev((s) => s.rev);
  useLibrary((s) => s.files);
  useGroups((s) => s.current);
  useSplit((s) => s.split?.side);
  if (!canGo(-1) && !canGo(1)) return null;
  return (
    <span className="flex items-center">
      <HistoryButton id={MENU.back.id} step={-1} />
      <HistoryButton id={MENU.forward.id} step={1} />
    </span>
  );
}

/**
 * One side closed: the side that stays keeps its list, now the left one, and
 * the closed side's list goes, so Back never leads to a side that is gone.
 */
function sideClosed(was: Split): void {
  const group = useGroups.getState().current;
  // Its last tab closed: the active side went and the other one stays.
  const activeClosed = useLibrary.getState().openTabs.length === 0;
  const stays = activeClosed ? (was.side === "left" ? "right" : "left") : was.side;
  const right = histories.get(keyOf(group, "right"));
  histories.delete(keyOf(group, "right"));
  if (stays === "right") {
    if (right) histories.set(group, right);
    else histories.delete(group);
  }
  // The tabs of the side that stays are shown next: not a step.
  if (activeClosed) {
    moving = true;
    queueMicrotask(() => (moving = false));
  }
  changed();
}

/**
 * Places in files Filemark renamed or moved take the new name. The active
 * file changes its id right after: that is no step.
 */
export function followHistory(moves: AddressMove[]): void {
  for (const h of histories.values()) for (const place of h.places) place.fileId = moveId(place.fileId, moves);
  moving = true;
  queueMicrotask(() => (moving = false));
  changed();
}

/** Starts keeping the history of this window. */
export function keepHistory(): void {
  useSplit.subscribe((now, before) => {
    // While another group comes, its own sides come with it: nothing closed.
    if (before.split && !now.split && !moving) sideClosed(before.split);
  });
  useGroups.subscribe((now, before) => {
    // A deleted group's lists go with it.
    if (now.groups !== before.groups && now.groups.length > 0) {
      const gone = [...histories.keys()].filter((key) => !now.groups.some((g) => g.id === groupOfKey(key)));
      gone.forEach((id) => histories.delete(id));
      if (gone.length) changed();
    }
    if (now.current === before.current) return;
    // The group that leaves keeps where you were; the tabs of the new one follow.
    leave(historyOf(before.current), useLibrary.getState().activeFileId);
    moving = true;
    queueMicrotask(() => (moving = false));
  });
  useLibrary.subscribe((now, before) => {
    if (now.activeFileId !== before.activeFileId) onActive(before.activeFileId, now.activeFileId);
    else if (now.scrollTarget !== before.scrollTarget && now.scrollTarget?.fileId === now.activeFileId) markPlace();
  });
  onActive(null, useLibrary.getState().activeFileId);
}

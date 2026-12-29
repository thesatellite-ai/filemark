import { useMemo } from "react";
import { canLeave } from "./editor/closeGuard";
import { create } from "zustand";
import type { ScrollStore, SplitParts, TabSource } from "@/app/host";
import { settle } from "@/app/renderGuard";
import { activeView, useLibrary, viewOfFile } from "@/app/store";
import { fileId, MIN_PANE_SHARE, type FileAddress, type OpenTarget, type PaneSide, type PaneTabs, type ProjectSession, type ShownTabs, type Split, type ViewMode } from "../../shared/contract";
import { applyTabOp, sameAddress, type TabOp, type Tabs } from "../../shared/tabOps";
import type { Command } from "./commands";
import { MENU_COMMANDS } from "../../shared/menuCommands";
import { addressOfId, saveSession, savedScroll, showTabs, shownTabs } from "./library";
import { isAppTab } from "../../shared/pages";
import { SplitDivider } from "./SplitDivider";

/**
 * Side by side. The shell's own tabs are always the active pane, the one keys,
 * the palette, links, search and the command line act on; the other pane is
 * kept here. Making the other pane active swaps the two. Each side's viewer
 * keeps the file it shows, so nothing is drawn again.
 */
/** `cramped`: the window has no room for two panes, so only the active one shows. */
export const useSplit = create<{ split: Split | null; cramped: boolean }>(() => ({ split: null, cramped: false }));

/** The least width of a pane, as when dragging the line between them. */
export const MIN_PANE_PX = 280;
/** Both come back only with some room to spare, so a window or sidebar
 *  dragged right at the limit does not make the other pane blink. */
const ROOM_SLACK_PX = 40;

/** Hides the other pane when two do not fit, and shows it again once they do. */
export function setRoom(width: number): void {
  const { cramped } = useSplit.getState();
  const next = cramped ? width < 2 * MIN_PANE_PX + ROOM_SLACK_PX : width < 2 * MIN_PANE_PX;
  if (next !== cramped) useSplit.setState({ cramped: next });
}

/** The side not shown for lack of room, if any. */
export function hiddenSide(): PaneSide | null {
  const { split, cramped } = useSplit.getState();
  return split && cramped ? otherSideOf(split.side) : null;
}

/** How long the other pane's scroll rests before it is saved. */
const SCROLL_SAVE_MS = 1000;
/** A new pane takes half the width. */
const HALF = 0.5;

/** True while the panes swap: the active file changes, but nobody went anywhere. */
let swapping = false;
export const isSwapping = (): boolean => swapping;

/** Where the active pane is; "left" while one pane shows. */
export const activeSide = (): PaneSide => useSplit.getState().split?.side ?? "left";

/** The tabs of the pane that is not active: their files stay known and reload too. */
export const otherTabs = (): FileAddress[] => useSplit.getState().split?.other.tabs ?? [];
export const otherTabIds = (): string[] => otherTabs().map(fileId);

/** The file the pane that is not active shows: it is being read too. */
export function otherShownId(): string | null {
  const active = useSplit.getState().split?.other.active;
  return active ? fileId(active) : null;
}
export const otherSideOf = (side: PaneSide): PaneSide => (side === "left" ? "right" : "left");

/** A session or another group came: its panes are shown, the active one as it was. */
export function takeSplit(session: Pick<ProjectSession, "split">): void {
  useSplit.setState({ split: session.split ?? null });
  // Before the library has the files' views, main.tsx does it.
  if (useLibrary.getState().hydrated) fillOtherViews();
}

/** How the pane on this side shows its file. */
export function viewOf(side: PaneSide): ViewMode {
  const { split } = useSplit.getState();
  return split && split.side !== side ? otherView(split.other) : activeView(useLibrary.getState());
}

/** How the pane that is not active shows its file. */
function otherView({ active, views }: PaneTabs): ViewMode {
  const id = active && fileId(active);
  return (id && views?.[id]) || viewOfFile(useLibrary.getState(), id);
}

/**
 * Each file has its own view, and the same file can have another one on each
 * side. The library holds the active side's views, so a change to one (key,
 * button, palette, command line) is that side's alone; the other side's are
 * kept with its tabs, for every tab, also while they are the same.
 */
const viewsFor = (tabs: readonly FileAddress[], kept?: Record<string, ViewMode>): Record<string, ViewMode> => {
  const library = useLibrary.getState();
  return Object.fromEntries(tabs.map(fileId).map((id) => [id, kept?.[id] ?? viewOfFile(library, id)]));
};

/** Another side that came without its files' views (an older session) shows them as this one does. */
export function fillOtherViews(): void {
  const { split } = useSplit.getState();
  if (split) useSplit.setState({ split: { ...split, other: { ...split.other, views: viewsFor(split.other.tabs, split.other.views) } } });
}

/** The active side takes over these views of the other one. */
function takeViews({ views }: PaneTabs, tabs: readonly FileAddress[]): void {
  if (views) useLibrary.getState().setFileViews(Object.fromEntries(tabs.map(fileId).flatMap((id) => (views[id] ? [[id, views[id]]] : []))));
}

/** Scrolling one side scrolls the other; kept with the two sides. */
export function setTogether(together: boolean): void {
  const { split } = useSplit.getState();
  if (split && Boolean(split.together) !== together) setSplit({ ...split, together });
}

/** The other pane, for saving the session. Nothing while one pane shows, so
 *  such a session is written as before side by side. */
export function splitToSave(): Pick<ShownTabs, "split"> {
  const { split } = useSplit.getState();
  return split ? { split } : {};
}

const noTabs = (): PaneTabs => ({ tabs: [], active: null, pinned: [], preview: null, scroll: {} });

/** The active pane with its read places and views. */
function activePane(): PaneTabs {
  const shown = shownTabs();
  const scroll: Record<string, number> = {};
  for (const tab of shown.tabs) {
    const top = savedScroll.load(fileId(tab));
    if (top !== undefined) scroll[fileId(tab)] = top;
  }
  return { ...shown, scroll, views: viewsFor(shown.tabs) };
}

/** Goes to a tab, on whichever side it is, or opens it here. */
export async function showTab(id: string): Promise<void> {
  if (!useLibrary.getState().openTabs.includes(id) && otherTabIds().includes(id)) focusSide(otherSideOf(activeSide()));
  await useLibrary.getState().setActive(id);
}

function setSplit(split: Split | null): void {
  useSplit.setState({ split });
  void saveSession();
}

/** Makes the pane on this side the active one. */
export function focusSide(side: PaneSide): void {
  const { split } = useSplit.getState();
  if (!split || split.side === side) return;
  const next = split.other;
  swapping = true;
  try {
    // One step for the viewers: both stores change before React draws.
    useSplit.setState({ split: { ...split, side, other: activePane() } });
    showTabs(next, { scroll: next.scroll, remember: false });
    takeViews(next, next.tabs);
  } finally {
    swapping = false;
  }
  // Its file was drawn already, in the other pane: there is nothing to guard.
  if (next.active) void settle(fileId(next.active));
}

/** The active pane got empty: the other one takes the window. */
function closeActivePane(): void {
  const { split } = useSplit.getState();
  if (!split) return;
  useSplit.setState({ split: null });
  showTabs(split.other, { scroll: split.other.scroll, remember: false });
  // The side that stays keeps its views.
  takeViews(split.other, split.other.tabs);
}

/** Closes the pane that is not active. Its tabs are never lost: they join
 *  this side after its own tabs (pinned ones with the pinned, at the left; a
 *  preview as a normal tab), with their read places and views, and the shown file stays. */
export function closeOtherSide(): void {
  const { split } = useSplit.getState();
  if (!split) return;
  const here = activePane();
  const other = split.other;
  const extra = (list: FileAddress[], into: FileAddress[]) => list.filter((t) => !into.some((u) => sameAddress(t, u)));
  const joining = extra(other.tabs, here.tabs);
  const tabs = [...here.tabs, ...joining];
  const pinned = [...here.pinned, ...extra(other.pinned, here.pinned)];
  const scroll = { ...other.scroll, ...here.scroll };
  useSplit.setState({ split: null });
  showTabs({ tabs, active: here.active, pinned, preview: here.preview }, { scroll, remember: false });
  takeViews(other, joining);
}

/** Closes the pane on this side: the other side becomes the active one and
 *  keeps the tabs of both, as when closing the other side. */
export function closeSide(side: PaneSide): void {
  if (useSplit.getState().split?.side === side) focusSide(otherSideOf(side));
  closeOtherSide();
}

/** Tabs of the other pane whose folder left the project close, as on the
 *  active side; a pane left without tabs closes. */
export function keepOtherTabs(files: Record<string, unknown>): void {
  const gone = otherTabs().filter((t) => !files[fileId(t)] && !isAppTab(t));
  if (gone.length) changeOther(...gone.map((file): TabOp => ({ kind: "close", file })));
}

/** Closes these tabs on the other pane, pinned ones too; a pane left without tabs closes. */
export function closeOnOther(ids: readonly string[]): void {
  const gone = otherTabs().filter((t) => ids.includes(fileId(t)));
  if (gone.length) changeOther(...gone.map((file): TabOp => ({ kind: "close", file })));
}

/** Changes the other pane's tabs; without tabs it closes. */
function changeOther(...ops: TabOp[]): void {
  const { split } = useSplit.getState();
  if (!split) return;
  const next = ops.reduce<Tabs>((tabs, op) => applyTabOp(tabs, op), split.other);
  if (next.tabs.length === 0) return setSplit(null);
  const keep = new Set(next.tabs.map(fileId));
  const scroll = Object.fromEntries(Object.entries(split.other.scroll).filter(([id]) => keep.has(id)));
  setSplit({ ...split, other: { ...next, scroll, views: viewsFor(next.tabs, split.other.views) } });
}

/**
 * Shows a file in the other pane, made when there is none, and makes that
 * pane active. With one pane and no tab, it simply opens.
 */
export async function openBeside(id: string, target?: OpenTarget, address?: FileAddress): Promise<void> {
  // A file made a moment ago may not be in the list yet; the command line
  // sends its address, and the watcher fills it in.
  const file = addressOfId(id) ?? address;
  if (!file) return;
  const library = useLibrary.getState();
  const { split } = useSplit.getState();
  if (!split && library.openTabs.length === 0) {
    await (target?.line !== undefined || target?.heading !== undefined ? library.openLocation(id, target) : library.setActive(id));
    return;
  }
  // A file that is not a tab there yet becomes one.
  if (split) changeOther({ kind: "add", file }, { kind: "show", file });
  else setSplit({ side: "left", ratio: HALF, other: { ...noTabs(), tabs: [file], active: file } });
  focusSide(otherSideOf(activeSide()));
  if (target?.line !== undefined || target?.heading !== undefined) await useLibrary.getState().openLocation(id, target);
}

/** Moves the shown tab to the other pane. Its last tab takes the pane along. */
export async function moveToOtherSide(): Promise<void> {
  const id = useLibrary.getState().activeFileId;
  if (id) moveTab(id, true);
}

/** Where a dragged tab was dropped: before or after this tab, else at the end. */
export interface TabPlace {
  id: string;
  after: boolean;
}

/** The tab as it arrives on a side: added once, pinned when it was pinned
 *  where it came from (a preview arrives as a normal tab), at its place, shown. */
function arrive(tabs: Tabs, file: FileAddress, pinned: boolean, place?: TabPlace): Tabs {
  let next = applyTabOp(tabs, { kind: "add", file });
  if (pinned) next = applyTabOp(next, { kind: "pin", file, pinned: true });
  else if (sameAddress(next.preview, file)) next = applyTabOp(next, { kind: "keep", file });
  if (place && place.id !== fileId(file)) {
    // The place counted without the moved tab, as the move takes it out first.
    const rest = next.tabs.filter((t) => !sameAddress(t, file));
    const at = rest.findIndex((t) => fileId(t) === place.id);
    if (at !== -1) next = applyTabOp(next, { kind: "move", file, position: at + (place.after ? 2 : 1) });
  }
  return applyTabOp(next, { kind: "show", file });
}

/**
 * Moves a tab to the other side, from either side: `fromActive` says which
 * one it is on. The side it lands on becomes the active one and shows it; it
 * keeps its read place and view, and a side left without tabs closes.
 */
export function moveTab(id: string, fromActive: boolean, place?: TabPlace): void {
  const file = addressOfId(id);
  const { split } = useSplit.getState();
  if (!file) return;
  if (fromActive) {
    const here = activePane();
    // One pane with one tab: there is nothing to move it away from.
    if (!split && here.tabs.length < 2) return;
    const there = split?.other ?? noTabs();
    const top = here.scroll[id];
    const other: PaneTabs = {
      ...arrive(there, file, here.pinned.some((t) => sameAddress(t, file)), place),
      scroll: top === undefined ? there.scroll : { ...there.scroll, [id]: top },
      views: { ...there.views, ...viewsFor([file]) },
    };
    setSplit(split ? { ...split, other } : { side: "left", ratio: HALF, other });
    focusSide(otherSideOf(activeSide()));
  } else {
    if (!split) return;
    const here = activePane();
    const top = split.other.scroll[id];
    showTabs(arrive(here, file, split.other.pinned.some((t) => sameAddress(t, file)), place), {
      scroll: top === undefined ? here.scroll : { ...here.scroll, [id]: top },
      remember: false,
    });
    takeViews(split.other, [file]);
  }
  // Where it came from is the side that is not active now.
  changeOther({ kind: "close", file });
}

/** A pane whose last tab closes goes away; the other one takes the window. */
export function keepPanesFilled(): void {
  useLibrary.subscribe((now, before) => {
    if (swapping || now.openTabs === before.openTabs || now.openTabs.length > 0) return;
    if (useSplit.getState().split) closeActivePane();
  });
}

let scrollTimer = 0;

/** Read places of the pane on one side, wherever its tabs are kept now. */
function paneScroll(side: PaneSide): ScrollStore {
  return {
    load: (id) => (side === activeSide() ? savedScroll.load(id) : useSplit.getState().split?.other.scroll[id]),
    save(id, top) {
      if (side === activeSide()) return savedScroll.save(id, top);
      const { split } = useSplit.getState();
      if (!split) return;
      // Not a change to draw: only kept for the next save.
      split.other.scroll[id] = top;
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => void saveSession(), SCROLL_SAVE_MS);
    },
  };
}
const SCROLLS: Record<PaneSide, ScrollStore> = { left: paneScroll("left"), right: paneScroll("right") };

/** The left pane's share, kept off the edges. `done`: the drag ended, save it. */
export function setRatio(ratio: number, done: boolean): void {
  const { split } = useSplit.getState();
  if (!split) return;
  const clamped = Math.min(1 - MIN_PANE_SHARE, Math.max(MIN_PANE_SHARE, ratio));
  useSplit.setState({ split: { ...split, ratio: clamped } });
  if (done) void saveSession();
}

/** The other pane's tabs, for its tab strip. */
function useOtherTabs(): TabSource {
  const other = useSplit((s) => s.split?.other ?? null);
  return useMemo(() => {
    const pane = other ?? noTabs();
    const show = (id: string): void => {
      focusSide(otherSideOf(activeSide()));
      void useLibrary.getState().setActive(id);
    };
    const op = (make: (file: FileAddress) => TabOp) => (id: string) => {
      const file = addressOfId(id);
      if (file) changeOther(make(file));
    };
    return {
      tabs: pane.tabs.map(fileId),
      active: pane.active && fileId(pane.active),
      marks: { pinned: pane.pinned.map(fileId), preview: pane.preview && fileId(pane.preview) },
      activate: show,
      // A file with unsaved text that this side does not show too is asked about first.
      close: (id: string) => void canLeave([id], "close", new Set(useLibrary.getState().openTabs)).then((ok) => ok && op((file) => ({ kind: "close", file }))(id)),
      keep: op((file) => ({ kind: "keep", file })),
    };
  }, [other]);
}

/** What the shell needs to draw two panes. */
export const splitParts: SplitParts = {
  useSplit() {
    const side = useSplit((s) => s.split?.side ?? null);
    const otherFile = useSplit((s) => (s.split?.other.active ? fileId(s.split.other.active) : null));
    const ratio = useSplit((s) => s.split?.ratio ?? HALF);
    const otherHidden = useSplit((s) => s.cramped);
    const own = useLibrary((s) => viewOfFile(s, otherFile));
    const otherView = useSplit((s) => (otherFile && s.split?.other.views?.[otherFile]) || null) ?? own;
    const together = useSplit((s) => s.split?.together ?? false);
    return useMemo(
      () => (side ? { side, otherFile, ratio, otherHidden, otherView, together } : null),
      [side, otherFile, ratio, otherHidden, otherView, together],
    );
  },
  setRoom,
  useOtherTabs,
  scrollOf: (side) => SCROLLS[side],
  focus: focusSide,
  close: closeSide,
  moveTab,
  Divider: SplitDivider,
};

const hasSplit = (): boolean => useSplit.getState().split !== null;
const hasFile = (): boolean => useLibrary.getState().activeFileId !== null;

export const SPLIT_COMMANDS: Command[] = [
  {
    id: "side-open",
    title: "Open to the side",
    group: "View",
    keywords: ["side by side", "split", "beside", "two", "other side"],
    codes: ["Mod+Backslash"],
    when: hasFile,
    run: () => void openBeside(useLibrary.getState().activeFileId!),
  },
  {
    id: "side-focus",
    title: "Go to the other side",
    group: "View",
    keywords: ["side by side", "split", "pane", "switch"],
    codes: ["Mod+Alt+Backslash"],
    when: hasSplit,
    run: () => focusSide(otherSideOf(activeSide())),
  },
  {
    id: "side-move",
    title: "Move tab to the other side",
    group: "View",
    keywords: ["side by side", "split", "pane"],
    when: () => hasFile() && (hasSplit() || useLibrary.getState().openTabs.length > 1),
    run: () => void moveToOtherSide(),
  },
  {
    ...MENU_COMMANDS.scrollTogether,
    title: () => (useSplit.getState().split?.together ? "Stop scrolling the sides together" : "Scroll the sides together"),
    group: "View",
    keywords: ["side by side", "split", "sync", "lock", "same place"],
    when: hasSplit,
    run: () => setTogether(!useSplit.getState().split?.together),
  },
  {
    id: "side-close",
    title: "Close the other side",
    group: "View",
    keywords: ["side by side", "split", "pane", "one"],
    when: hasSplit,
    run: closeOtherSide,
  },
];

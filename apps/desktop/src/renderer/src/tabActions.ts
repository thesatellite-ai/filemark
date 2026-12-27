import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress } from "../../shared/contract";
import { applyTabOp, sameAddress, type TabOp } from "../../shared/tabOps";
import { canCloseTabs } from "./editor/closeGuard";
import { useGroups } from "./groupState";
import { addressOfId, showTabs, shownTabs } from "./library";

/**
 * Pinned and preview tabs, and closing several tabs, done on the shown group
 * with the same tab changes the command line sends. So pinned tabs survive
 * "close others" whether it comes from the menu, the palette or a command.
 */

/** `remember` keeps the tabs that close for "Reopen closed tab". */
function change(id: string | null, op: (file: FileAddress | null) => TabOp | null, remember: boolean): void {
  const step = op(id ? addressOfId(id) : null);
  if (!step) return;
  const before = shownTabs();
  const next = applyTabOp(before, step);
  const closing = before.tabs.filter((t) => !next.tabs.some((n) => sameAddress(n, t))).map(fileId);
  if (closing.length === 0) return showTabs(next, { remember });
  // Unsaved text is asked about first; the tabs are taken again after the answer.
  void canCloseTabs(closing).then((ok) => ok && showTabs(applyTabOp(shownTabs(), step), { remember }));
}

export const isPinned = (id: string): boolean => useGroups.getState().pinned.includes(id);
export const isPreview = (id: string): boolean => useGroups.getState().preview === id;

export function pinTab(id: string, pinned: boolean): void {
  change(id, (file) => file && { kind: "pin", file, pinned }, false);
}

export function keepTab(id: string): void {
  if (isPreview(id)) change(id, (file) => file && { kind: "keep", file }, false);
}

/** Keeps `id` (or the shown tab) and the pinned ones. */
export function closeOtherTabs(id: string | null = null): void {
  change(id, (file) => ({ kind: "close-others", file }), true);
}

export function closeAllTabs(): void {
  change(null, () => ({ kind: "close-all" }), true);
}

export function closeTabsToRight(id: string | null = useLibrary.getState().activeFileId): void {
  change(id, (file) => file && { kind: "close-right", file }, true);
}

/** Tabs right of this one that "close to the right" would close. */
export function hasTabsToRight(id: string | null = useLibrary.getState().activeFileId): boolean {
  const { openTabs } = useLibrary.getState();
  const at = id ? openTabs.indexOf(id) : -1;
  return at !== -1 && openTabs.slice(at + 1).some((t) => !isPinned(t));
}

/**
 * Opens a file from the sidebar. A preview replaces the last preview tab in
 * its place, so clicking through twenty files leaves one tab. The file is
 * opened the normal way first, for the recent list and the render guard.
 */
export async function openFile(id: string, how: "preview" | "keep"): Promise<void> {
  const file = addressOfId(id);
  if (!file) return;
  const { setActive, openTabs } = useLibrary.getState();
  if (how === "keep" || openTabs.includes(id) || !useSettings.getState().settings.sidebar.previewTabs) {
    await setActive(id);
    if (how === "keep") keepTab(id);
    return;
  }
  await setActive(id);
  // It was added at the end; now it takes the old preview's place.
  const now = shownTabs();
  showTabs(applyTabOp({ ...now, tabs: now.tabs.filter((t) => !sameAddress(t, file)) }, { kind: "preview", file }), { remember: false });
}

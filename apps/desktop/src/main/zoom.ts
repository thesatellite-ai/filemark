import { APPEARANCE_KEY, hasOwn, readOwn, type OwnAppearance } from "../shared/appearance";
import type { AppState } from "./state";
import type { AppWindow } from "./windows";

/**
 * Zoom of the windows. Every window shows the same app page, so Chromium
 * would share one zoom across all of them. Each window is made "isolated" and
 * gets its zoom from here: the project's own zoom while it keeps its own
 * appearance, else the shared one.
 */

export const MAX_ZOOM_LEVEL = 5;
export const MIN_ZOOM_LEVEL = -3;
/** Electron's zoom: each level is 20% bigger than the one before. */
export const ZOOM_STEP = 1.2;
export const MIN_ZOOM_PERCENT = Math.ceil(ZOOM_STEP ** MIN_ZOOM_LEVEL * 100);
export const MAX_ZOOM_PERCENT = Math.floor(ZOOM_STEP ** MAX_ZOOM_LEVEL * 100);
/** Zoom in and out move half a level, as in a browser. */
const KEY_STEP = 0.5;
/** In the shared shelf: the zoom level of windows without their own. */
const SHARED_KEY = "zoom";

/** The zoom keys and menu, or a percent from the command line. */
export type ZoomChange = "in" | "out" | "reset" | { percent: number };

const clamp = (level: number): number => Math.min(MAX_ZOOM_LEVEL, Math.max(MIN_ZOOM_LEVEL, level));

function sharedLevel(state: AppState): number {
  const stored = state.shelf(null).value[SHARED_KEY];
  return typeof stored === "number" && Number.isFinite(stored) ? clamp(stored) : 0;
}

const ownOf = (state: AppState, projectId: string | null): OwnAppearance =>
  projectId ? readOwn(state.shelf(projectId).value[APPEARANCE_KEY]) : {};

function saveOwn(state: AppState, projectId: string, own: OwnAppearance): void {
  const shelf = state.shelf(projectId);
  shelf.value[APPEARANCE_KEY] = own;
  shelf.save();
}

function apply(state: AppState, win: AppWindow): void {
  if (win.browser.isDestroyed()) return;
  win.browser.webContents.setZoomLevel(ownOf(state, win.projectId).zoomLevel ?? sharedLevel(state));
}

/** Where a window is made: its own zoom, now and after each page load. */
export function prepareZoom(state: AppState, win: AppWindow): void {
  const contents = win.browser.webContents;
  contents.setZoomMode("isolated");
  apply(state, win);
  contents.on("did-finish-load", () => apply(state, win));
}

/** Zooms one window. A project that keeps its own appearance keeps the new
 *  zoom for itself; otherwise every window without its own zoom follows. */
export function changeZoom(state: AppState, windows: AppWindow[], win: AppWindow, change: ZoomChange): void {
  const now = win.browser.webContents.getZoomLevel();
  const wanted =
    change === "reset" ? 0
    : change === "in" ? now + KEY_STEP
    : change === "out" ? now - KEY_STEP
    : Math.log(change.percent / 100) / Math.log(ZOOM_STEP);
  const level = clamp(wanted);
  const own = ownOf(state, win.projectId);
  if (win.projectId && hasOwn(own)) {
    saveOwn(state, win.projectId, { ...own, zoomLevel: level });
    return apply(state, win);
  }
  const shelf = state.shelf(null);
  shelf.value[SHARED_KEY] = level;
  shelf.save();
  for (const other of windows) if (ownOf(state, other.projectId).zoomLevel === undefined) apply(state, other);
}

/**
 * After the project's own appearance was saved or removed. A project that
 * starts keeping its own appearance keeps the zoom it shows now; one that goes
 * back to the shared appearance shows the shared zoom again.
 */
export function appearanceChanged(state: AppState, win: AppWindow): void {
  const own = ownOf(state, win.projectId);
  if (win.projectId && hasOwn(own) && own.zoomLevel === undefined && !win.browser.isDestroyed()) {
    saveOwn(state, win.projectId, { ...own, zoomLevel: win.browser.webContents.getZoomLevel() });
  }
  apply(state, win);
}

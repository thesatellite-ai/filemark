import type { ThemeSettings } from "../../../../packages/viewer-core/src/themeDefaults";

/**
 * Zoom, text size and widths a project can keep for itself. Values it does not
 * keep follow the shared ones, so a project with nothing of its own looks like
 * every other window.
 */

/** In the project's storage shelf. */
export const APPEARANCE_KEY = "appearance";

/** Theme values a project can keep. */
export const OWN_THEME_KEYS = ["fontSize", "contentWidth", "githubWidth"] as const;
export type OwnThemeKey = (typeof OWN_THEME_KEYS)[number];

export interface OwnAppearance extends Partial<Pick<ThemeSettings, OwnThemeKey>> {
  /** Electron's zoom level of the project's window; main/zoom.ts. */
  zoomLevel?: number;
}

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What the shelf holds, keeping only values that make sense. */
export function readOwn(stored: unknown): OwnAppearance {
  const value = typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  const own: OwnAppearance = {};
  for (const key of [...OWN_THEME_KEYS, "zoomLevel"] as const) if (isNumber(value[key])) own[key] = value[key];
  return own;
}

export const hasOwn = (own: OwnAppearance): boolean => Object.keys(own).length > 0;

/** The shared theme with the project's own values on top. */
export function withOwn(theme: ThemeSettings, own: OwnAppearance): ThemeSettings {
  const next = { ...theme };
  for (const key of OWN_THEME_KEYS) if (own[key] !== undefined) next[key] = own[key];
  return next;
}

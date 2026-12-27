// The theme values without React, for hosts that only read or store them.

/**
 * Built-in theme modes are `light` / `dark` / `sepia`. The `(string & {})`
 * intersection widens the union to accept arbitrary custom theme names
 * (e.g. `neon`, `solarized`, `brand-b`) at runtime while still offering
 * autocomplete for the built-ins. Consumers register custom themes by
 * shipping a CSS file with an `html[data-theme="<name>"]` block and
 * feeding `<name>` to `setTheme({ mode: "<name>" })`. See
 * `docsi/THEMING.md` for the full theming contract.
 */
export type ThemeMode = "light" | "dark" | "sepia" | (string & {});

/** The themes with a dark page: code, diagrams and links on them use light
 *  colours. A stylesheet that needs the same names both. */
export const DARK_THEMES: ReadonlySet<string> = new Set(["dark", "neon"]);

export const isDarkTheme = (mode: ThemeMode | undefined): boolean => mode !== undefined && DARK_THEMES.has(mode);

export interface ThemeSettings {
  mode: ThemeMode;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  /**
   * Content-column width for GitHub preview mode. Kept SEPARATE from
   * `contentWidth` so GitHub mode defaults to (and resets to) GitHub's own
   * column while the normal reading width stays independent.
   */
  githubWidth: number;
  fontFamily: "sans" | "serif" | "mono";
}

export const DEFAULT_THEME: ThemeSettings = {
  mode: "light",
  fontSize: 14,
  lineHeight: 1.65,
  contentWidth: 760,
  githubWidth: 902,
  fontFamily: "sans",
};

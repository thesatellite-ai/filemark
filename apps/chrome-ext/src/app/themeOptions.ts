// The themes, fonts and size ranges people can pick. No React, so the desktop
// app's main process can check a setting against them too.

/**
 * Theme registry — metadata for every theme exposed in the picker.
 *
 * Structure is open to arbitrary growth (10, 50, 100 themes) because
 * the picker renders as a scrollable dropdown grouped by `category`.
 *
 * Adding your own theme:
 *   1. Write examples/themes/<name>.css with an `html[data-theme="<name>"]`
 *      override block (see examples/themes/neon.css for a template).
 *   2. Import it once from apps/chrome-ext/src/app/main.tsx +
 *      apps/playground/src/main.tsx (Vite bundles it into the final CSS).
 *   3. Append an entry to THEMES below.
 *   4. Users see it in the Theme dropdown and pick it → data-theme is
 *      set on <html> → every component reads the new --fm-* tokens.
 *
 * Spec: docsi/THEMING.md — §3 (contract), §6 (token catalog).
 */
interface ThemeOption {
  /** Value written to html[data-theme="…"]. */
  id: string;
  /** Display name in the picker. */
  label: string;
  /** Category for <optgroup> grouping. */
  category: "Built-in" | "Demo" | "Custom";
  /** One-liner shown below the dropdown when this theme is selected. */
  description?: string;
}

export const THEMES: ThemeOption[] = [
  {
    id: "light",
    label: "Light",
    category: "Built-in",
    description: "Default light mode.",
  },
  {
    id: "dark",
    label: "Dark",
    category: "Built-in",
    description: "Default dark mode.",
  },
  {
    id: "sepia",
    label: "Sepia",
    category: "Built-in",
    description: "Warm paper tones for long-form reading.",
  },
  {
    id: "neon",
    label: "Neon",
    category: "Demo",
    description: "Electric violet canvas with vivid chip accents.",
  },
  {
    id: "solarized",
    label: "Solarized",
    category: "Demo",
    description: "Ethan Schoonover's palette — warm paper, muted teal accents, serif prose.",
  },
];

export const FONTS = ["sans", "serif", "mono"] as const;

export const THEME_RANGES = {
  fontSize: { min: 12, max: 22, step: 1 },
  lineHeight: { min: 1.3, max: 2, step: 0.05 },
  width: { min: 560, max: 2400, step: 40 },
};

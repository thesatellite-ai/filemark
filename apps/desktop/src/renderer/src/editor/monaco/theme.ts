import type { Monaco } from "./setup";

/**
 * The editor in the app's own colours, whatever the theme: they are read from
 * the page's colour tokens, so light, dark, sepia and any later theme match.
 */

/** One CSS colour as "#rrggbbaa", read back from a drawn pixel, as the page's tokens may be oklch. */
function hexOf(color: string, context: CanvasRenderingContext2D): string {
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = color;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return `#${[r, g, b, a].map((n) => (n ?? 0).toString(16).padStart(2, "0")).join("")}`;
}

/** A colour with a share of its opacity, as "#rrggbbaa". */
const faded = (hex: string, share: number): string => `${hex.slice(0, 7)}${Math.round(share * 255).toString(16).padStart(2, "0")}`;

function lightness(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

const THEME = "filemark";
let last = "";

/** Sets the editors' colours from the page's tokens now. */
export function applyTheme(monaco: Monaco): void {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string): string => hexOf(style.getPropertyValue(`--${name}`).trim() || fallback, context);
  const background = token("background", "#ffffff");
  const foreground = token("foreground", "#000000");
  const muted = token("muted", background);
  const mutedText = token("muted-foreground", foreground);
  const border = token("border", mutedText);
  const primary = token("ring", mutedText);
  const dark = lightness(background) < 0.5;
  const colors = {
    "editor.background": background,
    "editor.foreground": foreground,
    "editorLineNumber.foreground": faded(mutedText, 0.7),
    "editorLineNumber.activeForeground": foreground,
    "editorCursor.foreground": foreground,
    "editor.lineHighlightBackground": faded(muted, 0.6),
    "editor.lineHighlightBorder": "#00000000",
    "editor.selectionBackground": faded(primary, dark ? 0.45 : 0.3),
    "editor.inactiveSelectionBackground": faded(primary, 0.18),
    "editorIndentGuide.background1": faded(border, 0.8),
    "editorWhitespace.foreground": faded(mutedText, 0.4),
    "editorWidget.background": muted,
    "editorWidget.border": border,
    "editorGutter.background": background,
    "minimap.background": background,
    "scrollbarSlider.background": faded(mutedText, 0.2),
    "scrollbarSlider.hoverBackground": faded(mutedText, 0.35),
    "scrollbarSlider.activeBackground": faded(mutedText, 0.5),
    "input.background": background,
    "input.border": border,
    "focusBorder": faded(primary, 0.6),
  };
  const key = JSON.stringify(colors);
  if (key === last) return;
  last = key;
  monaco.editor.defineTheme(THEME, { base: dark ? "vs-dark" : "vs", inherit: true, rules: [], colors });
  monaco.editor.setTheme(THEME);
}

/** The theme name to give each new editor. */
export const EDITOR_THEME = THEME;

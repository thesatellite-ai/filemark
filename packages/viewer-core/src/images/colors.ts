export interface Rgba {
  /** "#rrggbb", which every program that opens SVG can read. */
  hex: string;
  alpha: number;
}

const cache = new Map<string, Rgba>();
const CACHE_MAX = 2000;
let ctx: CanvasRenderingContext2D | null = null;

const hex = (n: number): string => Math.round(n).toString(16).padStart(2, "0");

/** Any CSS colour as sRGB; the themes use oklch and color-mix, which only
 *  browsers know. Null when it is no colour. */
export function toRgba(color: string): Rgba | null {
  const plain = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color);
  if (plain) return { hex: `#${hex(+plain[1]!)}${hex(+plain[2]!)}${hex(+plain[3]!)}`, alpha: plain[4] === undefined ? 1 : +plain[4] };
  if (!color || color === "none" || color === "transparent") return { hex: "#000000", alpha: 0 };
  const known = cache.get(color);
  if (known) return known;
  if (!CSS.supports("color", color)) return null;
  if (!ctx) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    ctx = canvas.getContext("2d", { willReadFrequently: true });
  }
  if (!ctx) return null;
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data as unknown as [number, number, number, number];
  const found: Rgba = { hex: `#${hex(r)}${hex(g)}${hex(b)}`, alpha: Math.round((a / 255) * 1000) / 1000 };
  if (cache.size > CACHE_MAX) cache.clear();
  cache.set(color, found);
  return found;
}

/** `top` painted over an opaque `under`. */
function over(top: Rgba, under: string): string {
  const at = (color: string, i: number): number => parseInt(color.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => hex(at(top.hex, i) * top.alpha + at(under, i) * (1 - top.alpha))).join("")}`;
}

/** The colour the reader sees behind an element. */
export function backgroundOf(el: Element): string {
  const layers: Rgba[] = [];
  for (let at: Element | null = el; at; at = at.parentElement) {
    const color = toRgba(getComputedStyle(at).backgroundColor);
    if (!color || color.alpha === 0) continue;
    layers.push(color);
    if (color.alpha === 1) break;
  }
  return layers.reduceRight((under, layer) => over(layer, under), "#ffffff");
}

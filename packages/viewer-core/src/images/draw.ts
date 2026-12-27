import { backgroundOf, toRgba } from "./colors";
import { asDataUrl, fontAttributes, fontCss, isPageFont, type FontUse } from "./fonts";
import { EXPORT_SKIP_ATTR, VISUAL_SVG_ATTR } from "./types";

/**
 * Draws what is on the page again as one SVG that stands on its own: every
 * style is written on the element it belongs to, and HTML (the labels of
 * Mermaid, the title and legend of a chart) becomes plain SVG text and boxes.
 * So the file looks the same in programs that know no CSS and no HTML, and a
 * canvas can turn it into a PNG without being locked.
 */
export interface Drawing {
  svg: string;
  /** In CSS pixels. */
  width: number;
  height: number;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
/** Room around the drawing. */
const PADDING = 16;

/** Styles a child takes from its parent, with the value they start from. */
const INHERITED: Record<string, string> = {
  "stroke-width": "1px",
  "stroke-linecap": "butt",
  "stroke-linejoin": "miter",
  "stroke-miterlimit": "4",
  "stroke-dasharray": "none",
  "stroke-dashoffset": "0px",
  "fill-rule": "nonzero",
  "clip-rule": "nonzero",
  "paint-order": "normal",
  "marker-mid": "none",
  "font-family": "",
  "font-size": "",
  "font-weight": "400",
  "font-style": "normal",
  "letter-spacing": "normal",
  "word-spacing": "0px",
  "text-anchor": "start",
  "dominant-baseline": "auto",
  "shape-rendering": "auto",
  direction: "ltr",
  visibility: "visible",
};

/** Styles that belong to one element only. */
const OWN: Record<string, string> = {
  opacity: "1",
  "clip-path": "none",
  mask: "none",
  filter: "none",
  "alignment-baseline": "auto",
  "baseline-shift": "0px",
  "vector-effect": "none",
};

/** Colours: written together with how see-through they are. */
const PAINTS = [
  { color: "fill", opacity: "fill-opacity", initial: "rgb(0, 0, 0)" },
  { color: "stroke", opacity: "stroke-opacity", initial: "none" },
];
const PAINTS_OF: Record<string, { color: string; opacity: string }> = {
  stop: { color: "stop-color", opacity: "stop-opacity" },
  feFlood: { color: "flood-color", opacity: "flood-opacity" },
  feDropShadow: { color: "flood-color", opacity: "flood-opacity" },
};

const STYLE_ATTRS = new Set([
  ...Object.keys(INHERITED),
  ...Object.keys(OWN),
  ...PAINTS.flatMap((p) => [p.color, p.opacity]),
  ..."marker marker-start marker-end stop-color stop-opacity flood-color flood-opacity color style class display transform transform-origin tabindex role cursor pointer-events overflow href src".split(" "),
]);

const SIZE_ATTRS: Record<string, string[]> = {
  rect: ["x", "y", "width", "height", "rx", "ry"],
  circle: ["cx", "cy", "r"],
  ellipse: ["cx", "cy", "rx", "ry"],
  line: ["x1", "y1", "x2", "y2"],
  image: ["x", "y", "width", "height"],
};
/** Of those, the ones a stylesheet can set. */
const CSS_SIZES = new Set(["x", "y", "width", "height", "rx", "ry", "cx", "cy", "r"]);

const DROPPED = new Set(["script", "style", "metadata", "animate", "animateMotion", "animateTransform", "set"]);
/** Lines whose ends can carry an arrowhead. */
const LINES = new Set(["path", "line", "polyline", "polygon"]);
/** What a line passes on to its arrowheads. */
const WHOLE_LINE = ["transform", "opacity", "clip-path", "mask", "filter"];
/** How far back from its end a line is looked at to see where it points. */
const TANGENT = 0.5;

/** Only drawn where something points at them, so they have no place on the screen. */
const DEFINITIONS = new Set(["defs", "marker", "clipPath", "mask", "pattern", "symbol", "linearGradient", "radialGradient", "filter"]);

const round = (n: number): string => String(Math.round(n * 1000) / 1000);
const px = (value: string): number => parseFloat(value) || 0;
const localUrls = (value: string): string => value.replace(/url\((["']?)[^"')]*#([^"')]+)\1\)/g, "url(#$2)");
const isSvg = (el: Element): el is SVGElement => el.namespaceURI === SVG_NS;
// eslint-disable-next-line no-control-regex
const cleanText = (text: string): string => text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");

function matrixText(m: DOMMatrix): string {
  return `matrix(${[m.a, m.b, m.c, m.d, m.e, m.f].map((n) => String(Math.round(n * 1e5) / 1e5)).join(" ")})`;
}
const isIdentity = (m: DOMMatrix): boolean =>
  [m.a - 1, m.b, m.c, m.d - 1, m.e, m.f].every((n) => Math.abs(n) < 1e-5);

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Dashes without gaps are a plain line, which some programs draw wrong. */
function dashes(value: string): string {
  const sizes = value.match(/[\d.]+/g)?.map(Number) ?? [];
  const solid = sizes.every((n) => n === 0) || (sizes.length % 2 === 0 && sizes.every((n, i) => i % 2 === 0 || n === 0));
  return solid ? "none" : value;
}

/** Where HTML is being drawn: how a place on the screen becomes a place in the SVG. */
interface Place {
  toLocal: DOMMatrix;
  /** Styles the surrounding SVG passes on; null: none. */
  around: CSSStyleDeclaration | null;
  /** Lines through or under the text, from any element around it. */
  lines: string;
}

let measuring: CanvasRenderingContext2D | null = null;
const ascents = new Map<string, number>();

/** From the top of a line of text to its baseline. */
function ascentOf(style: CSSStyleDeclaration): number {
  const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const known = ascents.get(font);
  if (known !== undefined) return known;
  measuring ??= document.createElement("canvas").getContext("2d");
  if (!measuring) return px(style.fontSize) * 0.9;
  measuring.font = font;
  const ascent = Math.round(measuring.measureText("x").fontBoundingBoxAscent);
  ascents.set(font, ascent);
  return ascent;
}

/** How far below its place the baseline of a text is, for each way to place it. */
function baselines(style: CSSStyleDeclaration): Record<string, number> {
  const ascent = ascentOf(style);
  if (!measuring) return {};
  measuring.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const { fontBoundingBoxDescent: descent, actualBoundingBoxAscent: xHeight } = measuring.measureText("x");
  return { alphabetic: 0, central: (ascent - descent) / 2, middle: xHeight / 2, hanging: ascent * 0.8, "text-before-edge": ascent, "text-after-edge": -descent };
}

class Drawer {
  readonly doc = document.implementation.createDocument(SVG_NS, "svg", null);
  readonly root = this.doc.documentElement;
  readonly fonts = new Map<string, FontUse>();
  readonly pending: Promise<void>[] = [];
  /** What is drawn beyond the element itself, such as a chart wider than its scroll box. */
  readonly extent: Box[] = [];
  private clips = 0;

  add(parent: Element, tag: string, attrs: Record<string, string | number | null | undefined> = {}): Element {
    const el = this.doc.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) {
      if (value === null || value === undefined) continue;
      el.setAttribute(name, typeof value === "number" ? round(value) : value);
    }
    parent.appendChild(el);
    return el;
  }

  private useFont(style: CSSStyleDeclaration): void {
    const use = { family: style.fontFamily, weight: style.fontWeight, style: style.fontStyle };
    this.fonts.set(Object.values(use).join("|"), use);
  }

  private paint(out: Element, color: string, opacityAttr: string, colorAttr: string, opacity: number): void {
    if (color.startsWith("url(")) {
      // What follows the link is a second choice that no drawing here needs.
      out.setAttribute(colorAttr, /^url\([^)]*\)/.exec(localUrls(color))?.[0] ?? "none");
    } else {
      const rgba = toRgba(color);
      if (color !== "none" && !rgba) {
        out.setAttribute(colorAttr, color); // context-stroke
      } else if (color === "none" || !rgba || rgba.alpha === 0) {
        out.setAttribute(colorAttr, "none");
        return;
      } else {
        out.setAttribute(colorAttr, rgba.hex);
        opacity *= rgba.alpha;
      }
    }
    out.setAttribute(opacityAttr, round(opacity));
  }

  /** Writes the styles that differ from those of `around`. */
  private writeStyles(out: Element, style: CSSStyleDeclaration, around: CSSStyleDeclaration | null, tag: string): void {
    for (const { color, opacity, initial } of PAINTS) {
      const now = style.getPropertyValue(color);
      const nowOpacity = style.getPropertyValue(opacity);
      const was = around ? around.getPropertyValue(color) : initial;
      const wasOpacity = around ? around.getPropertyValue(opacity) : "1";
      if (now === was && nowOpacity === wasOpacity) continue;
      this.paint(out, now, opacity, color, px(nowOpacity));
      if (out.getAttribute(opacity) === "1" && wasOpacity === "1" && (toRgba(was)?.alpha ?? 1) === 1) out.removeAttribute(opacity);
    }
    for (const [name, initial] of Object.entries(INHERITED)) {
      const read = name === "stroke-dasharray" ? dashes : String;
      const value = read(style.getPropertyValue(name));
      if (!value || value === (around ? read(around.getPropertyValue(name)) : initial)) continue;
      if (name === "font-family") for (const [attr, text] of Object.entries(fontAttributes(value, isPageFont))) out.setAttribute(attr, text);
      else out.setAttribute(name, localUrls(value));
    }
    for (const [name, initial] of Object.entries(OWN)) {
      const value = style.getPropertyValue(name);
      if (value && value !== initial && value !== "baseline") out.setAttribute(name, localUrls(value));
    }
    const own = PAINTS_OF[tag];
    if (own) this.paint(out, style.getPropertyValue(own.color), own.opacity, own.color, px(style.getPropertyValue(own.opacity)));
    if (tag === "text" || tag === "tspan" || tag === "textPath") {
      const line = style.textDecorationLine;
      if (line && line !== "none") out.setAttribute("text-decoration", line);
      if (style.whiteSpace.startsWith("pre") || style.whiteSpace === "break-spaces") out.setAttributeNS(XML_NS, "xml:space", "preserve");
    }
  }

  private copyAttributes(el: SVGElement, out: Element, tag: string): void {
    for (const { name, value } of el.attributes) {
      if (STYLE_ATTRS.has(name) || /^(on|data-|aria-|xmlns)/i.test(name) || name.includes(":")) continue;
      out.setAttribute(name, localUrls(value));
    }
    const style = getComputedStyle(el);
    for (const name of SIZE_ATTRS[tag] ?? []) {
      const set = el.getAttribute(name);
      // A percentage is of the SVG around it, which is not in the new file.
      const measured = set?.endsWith("%") ? (el as unknown as Record<string, SVGAnimatedLength>)[name]?.baseVal.value : undefined;
      const css = CSS_SIZES.has(name) ? style.getPropertyValue(name) : "";
      if (measured !== undefined) out.setAttribute(name, round(measured));
      else if (/^-?[\d.]+px$/.test(css) && (set !== null || px(css) !== 0)) out.setAttribute(name, round(px(css)));
    }
  }

  /** How an SVG element is moved against its parent. */
  private transformOf(el: SVGGraphicsElement): string | null {
    const styled = el.style.transform || el.style.transformOrigin;
    const attribute = el.getAttribute("transform");
    if (!styled && attribute) return attribute;
    if (getComputedStyle(el).transform === "none") return null;
    return this.placeIn(el);
  }

  private placeIn(el: SVGGraphicsElement): string | null {
    const parent = (el.parentElement as unknown as SVGGraphicsElement | null)?.getScreenCTM?.();
    const own = el.getScreenCTM();
    if (!parent || !own) return null;
    const m = DOMMatrix.fromMatrix(parent).inverse().multiply(DOMMatrix.fromMatrix(own));
    return isIdentity(m) ? null : matrixText(m);
  }

  private picture(out: Element, src: string, source?: HTMLImageElement): void {
    if (!src) return out.remove();
    this.pending.push(
      asDataUrl(src)
        .catch(() => {
          // The address can't be read, but the picture may already be here.
          const canvas = document.createElement("canvas");
          if (!source?.naturalWidth) throw new Error("not loaded");
          canvas.width = source.naturalWidth;
          canvas.height = source.naturalHeight;
          canvas.getContext("2d")!.drawImage(source, 0, 0);
          return canvas.toDataURL("image/png");
        })
        .then(
          (data) => out.setAttribute("href", data),
          () => out.remove(),
        ),
    );
  }

  svgChildren(el: Element, out: Element, style: CSSStyleDeclaration, inDefs: boolean): void {
    for (const child of el.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const text = cleanText(child.nodeValue ?? "");
        // Outside of text it is only the layout of the source.
        if (text.trim() || el.closest("text")) out.appendChild(this.doc.createTextNode(text));
      } else if (child instanceof Element && isSvg(child)) {
        this.svgElement(child, out, style, inDefs);
        // Of the choices in a <switch>, a browser draws the first.
        if (el.localName === "switch") break;
      }
    }
  }

  private svgElement(el: SVGElement, parent: Element, around: CSSStyleDeclaration, inDefs: boolean): void {
    const tag = el.localName;
    if (DROPPED.has(tag) || el.hasAttribute(EXPORT_SKIP_ATTR)) return;
    const style = getComputedStyle(el);
    const definition = inDefs || DEFINITIONS.has(tag);
    if (style.display === "none" && !definition) return;

    if (tag === "foreignObject") {
      const m = (el as SVGForeignObjectElement).getScreenCTM();
      if (!m || definition) return;
      const group = this.add(parent, "g", { transform: this.transformOf(el as SVGForeignObjectElement) });
      this.writeStyles(group, style, around, tag);
      const place: Place = { toLocal: DOMMatrix.fromMatrix(m).inverse(), around: style, lines: "" };
      for (const child of el.children) this.html(child, group, place);
      if (!group.childNodes.length) group.remove();
      return;
    }

    const nestedSvg = tag === "svg" && !definition;
    const out = this.add(parent, nestedSvg || tag === "a" || tag === "switch" ? "g" : tag);
    if (nestedSvg) {
      const id = el.id;
      if (id) out.setAttribute("id", id);
      const transform = this.placeIn(el as SVGSVGElement);
      if (transform) out.setAttribute("transform", transform);
    } else {
      if (tag !== "a" && tag !== "switch") this.copyAttributes(el, out, tag);
      const transform = definition ? el.getAttribute("transform") : "getScreenCTM" in el ? this.transformOf(el as SVGGraphicsElement) : null;
      if (transform) out.setAttribute("transform", transform);
      const href = el.getAttribute("href") ?? el.getAttributeNS("http://www.w3.org/1999/xlink", "href");
      if (href && tag === "image") this.picture(out, new URL(href, document.baseURI).href);
      else if (href?.startsWith("#") && tag !== "a") out.setAttribute("href", href);
    }
    this.writeStyles(out, style, around, tag);
    if (tag === "text") this.useFont(style);
    else if (tag === "tspan" && out.hasAttribute("font-family")) this.useFont(style);
    else if (tag === "tspan" && (out.hasAttribute("font-weight") || out.hasAttribute("font-style"))) this.useFont(style);
    this.svgChildren(el, out, style, definition);
    if (tag === "text" && !definition) this.plainText(el, out, style, around);
    if (!definition && LINES.has(tag) && style.visibility === "visible") this.arrowheads(el as SVGGeometryElement, out, style, around);
  }

  /** Writes SVG text without what many programs leave out: lines of text that
   *  are not placed by their baseline, and colours set on a part of a text. */
  private plainText(el: Element, out: Element, style: CSSStyleDeclaration, around: CSSStyleDeclaration): void {
    out.removeAttribute("alignment-baseline"); // means nothing on a whole text
    const base = style.dominantBaseline;
    const parts = [...el.querySelectorAll("tspan")].map((part) => getComputedStyle(part));
    const down = base === "auto" ? null : (baselines(style)[base] ?? null);
    if (down !== null && parts.every((p) => p.dominantBaseline === base && /^(auto|baseline)$/.test(p.alignmentBaseline))) {
      if (around.dominantBaseline === "auto") out.removeAttribute("dominant-baseline");
      else out.setAttribute("dominant-baseline", "auto");
      out.setAttribute("transform", `${out.getAttribute("transform") ?? ""} translate(0 ${round(down)})`.trim());
    }

    const spans = [...out.children];
    if (!spans.length || [...out.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim())) return;
    for (const name of PAINTS.flatMap((p) => [p.color, p.opacity])) {
      const value = spans[0]!.getAttribute(name);
      if (value === null || spans.some((s) => s.getAttribute(name) !== value)) continue;
      out.setAttribute(name, value);
      for (const span of spans) span.removeAttribute(name);
    }
  }

  /** Draws the arrowheads of a line as shapes: Preview on a Mac and others leave markers out. */
  private arrowheads(line: SVGGeometryElement, out: Element, style: CSSStyleDeclaration, around: CSSStyleDeclaration): void {
    const ends = (["start", "end"] as const).flatMap((end) => {
      const id = /#([^"')]+)["']?\)/.exec(style.getPropertyValue(`marker-${end}`))?.[1];
      const marker = id ? document.getElementById(id) : null;
      return marker instanceof SVGMarkerElement ? [{ end, marker }] : [];
    });
    if (!ends.length) return;
    let length: number;
    try {
      length = line.getTotalLength();
    } catch {
      return; // a line without points
    }
    let parent: Element = out.parentElement!;
    const shared = WHOLE_LINE.filter((name) => out.hasAttribute(name));
    if (shared.length) {
      const group = this.add(parent, "g");
      for (const name of shared) {
        group.setAttribute(name, out.getAttribute(name)!);
        out.removeAttribute(name);
      }
      group.appendChild(out);
      parent = group;
    }

    for (const { end, marker } of ends) {
      const at = line.getPointAtLength(end === "start" ? 0 : length);
      const near = line.getPointAtLength(end === "start" ? Math.min(TANGENT, length) : Math.max(0, length - TANGENT));
      const forward = end === "start" ? { x: near.x - at.x, y: near.y - at.y } : { x: at.x - near.x, y: at.y - near.y };
      const orient = marker.getAttribute("orient") ?? "0";
      let angle = orient.startsWith("auto") ? (Math.atan2(forward.y, forward.x) * 180) / Math.PI : parseFloat(orient) || 0;
      if (orient === "auto-start-reverse" && end === "start") angle += 180;

      const width = marker.markerWidth.baseVal.value;
      const height = marker.markerHeight.baseVal.value;
      if (!width || !height) continue;
      const unit = marker.getAttribute("markerUnits") === "userSpaceOnUse" ? 1 : px(style.strokeWidth);
      const view = marker.hasAttribute("viewBox") ? marker.viewBox.baseVal : null;
      const fit = view?.width && view.height ? Math.min(width / view.width, height / view.height) : 1;
      const m = new DOMMatrix().translate(at.x, at.y).rotate(angle).scale(unit * fit).translate(-marker.refX.baseVal.value, -marker.refY.baseVal.value);

      // The room it may draw in, with its view box in the middle.
      const [w, h] = [width / fit, height / fit];
      const room = { x: view ? view.x - (w - view.width) / 2 : 0, y: view ? view.y - (h - view.height) / 2 : 0, width: w, height: h };
      const markerStyle = getComputedStyle(marker);
      const head = this.add(parent, "g", { transform: matrixText(m) });
      const inside = markerStyle.overflow === "visible" ? head : this.clipped(head, room);
      const group = this.add(inside, "g");
      this.writeStyles(group, markerStyle, around, "marker");
      this.svgChildren(marker, group, markerStyle, true);
      for (const part of [group, ...group.querySelectorAll("*")]) {
        part.removeAttribute("id");
        for (const { color, opacity } of PAINTS) {
          const from = /^context-(stroke|fill)$/.exec(part.getAttribute(color) ?? "")?.[1];
          if (from) this.paint(part, style.getPropertyValue(from), opacity, color, px(style.getPropertyValue(`${from}-opacity`)));
        }
      }
    }
  }

  private box(rect: DOMRect, { toLocal }: Place): Box {
    const from = toLocal.transformPoint({ x: rect.left, y: rect.top });
    const to = toLocal.transformPoint({ x: rect.right, y: rect.bottom });
    return { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) };
  }

  /** Background and border of an HTML element. */
  private boxes(el: Element, out: Element, style: CSSStyleDeclaration, place: Place): void {
    const back = toRgba(style.backgroundColor);
    const sides = (["top", "right", "bottom", "left"] as const).map((side) => ({
      side,
      width: style.getPropertyValue(`border-${side}-style`) === "none" ? 0 : px(style.getPropertyValue(`border-${side}-width`)),
      line: style.getPropertyValue(`border-${side}-style`),
      color: style.getPropertyValue(`border-${side}-color`),
    }));
    const drawn = sides.filter((s) => s.width > 0 && toRgba(s.color)?.alpha);
    if (!back?.alpha && !drawn.length) return;
    const same = drawn.length === 4 && sides.every((s) => s.width === sides[0]!.width && s.color === sides[0]!.color);
    const clear = place.around && place.around.stroke !== "none" ? "none" : null;

    for (const rect of el.getClientRects()) {
      const b = this.box(rect, place);
      if (b.width <= 0 || b.height <= 0) continue;
      const corner = style.borderTopLeftRadius;
      const radius = Math.min(corner.endsWith("%") ? (px(corner) / 100) * b.width : px(corner), b.width / 2, b.height / 2);
      const inset = same ? sides[0]!.width / 2 : 0;
      if (back?.alpha || same) {
        const shape = this.add(out, "rect", {
          x: b.x + inset,
          y: b.y + inset,
          width: Math.max(0, b.width - inset * 2),
          height: Math.max(0, b.height - inset * 2),
          rx: radius > inset ? radius - inset : null,
          stroke: clear,
        });
        this.paint(shape, style.backgroundColor, "fill-opacity", "fill", 1);
        if (same) {
          this.paint(shape, sides[0]!.color, "stroke-opacity", "stroke", 1);
          shape.setAttribute("stroke-width", round(sides[0]!.width));
          if (sides[0]!.line === "dashed" || sides[0]!.line === "dotted") shape.setAttribute("stroke-dasharray", round(sides[0]!.width * (sides[0]!.line === "dashed" ? 3 : 1)));
        }
      }
      if (same) continue;
      for (const { side, width, color } of drawn) {
        const flat = side === "top" || side === "bottom";
        const line = this.add(out, "rect", {
          x: side === "right" ? b.x + b.width - width : b.x,
          y: side === "bottom" ? b.y + b.height - width : b.y,
          width: flat ? b.width : width,
          height: flat ? width : b.height,
          stroke: clear,
        });
        this.paint(line, color, "fill-opacity", "fill", 1);
      }
    }
  }

  html(el: Element, parent: Element, place: Place): void {
    if (el.hasAttribute(EXPORT_SKIP_ATTR) || el.classList.contains("recharts-tooltip-wrapper")) return;
    if (isSvg(el)) return this.svgInHtml(el as SVGSVGElement, parent, place);
    const style = getComputedStyle(el);
    if (style.display === "none" || style.opacity === "0") return;

    let out = parent;
    if (style.opacity !== "1") out = this.add(out, "g", { opacity: style.opacity });
    const visible = style.visibility === "visible";
    if (visible) this.boxes(el, out, style, place);
    if (/hidden|clip/.test(style.overflowX + style.overflowY) && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
      out = this.clipped(out, this.box(el.getBoundingClientRect(), place));
    }

    if (el instanceof HTMLImageElement) {
      if (!visible) return;
      const b = this.box(el.getBoundingClientRect(), place);
      this.picture(this.add(out, "image", { ...b }), el.currentSrc || el.src, el);
      return;
    }
    const line = style.textDecorationLine;
    const inside: Place = line && line !== "none" ? { ...place, lines: `${place.lines} ${line}`.trim() } : place;
    for (const child of el.childNodes) {
      if (child instanceof Element) this.html(child, out, inside);
      else if (child instanceof Text && visible) this.text(child, out, style, inside);
    }
  }

  private clipped(out: Element, box: Box): Element {
    const id = `fv-clip-${++this.clips}`;
    this.add(this.add(out, "clipPath", { id }), "rect", { ...box });
    return this.add(out, "g", { "clip-path": `url(#${id})` });
  }

  private svgInHtml(svg: SVGSVGElement, parent: Element, place: Place): void {
    const style = getComputedStyle(svg);
    const m = svg.getScreenCTM?.();
    if (!m || style.display === "none" || style.visibility !== "visible") return;
    const b = this.box(svg.getBoundingClientRect(), place);
    if (!b.width || !b.height) return;
    this.extent.push(b);
    const local = place.toLocal.multiply(DOMMatrix.fromMatrix(m));
    const out = this.add(style.overflow === "visible" ? parent : this.clipped(parent, b), "g", { transform: isIdentity(local) ? null : matrixText(local) });
    this.writeStyles(out, style, place.around, "svg");
    this.svgChildren(svg, out, style, false);
  }

  /** One <text> for each line the words are laid out in. */
  private text(node: Text, out: Element, style: CSSStyleDeclaration, place: Place): void {
    const source = node.data;
    if (!source.trim()) return;
    const keep = style.whiteSpace.startsWith("pre") && style.whiteSpace !== "pre-line";
    const range = document.createRange();
    const lines: { from: number; to: number; rect: DOMRect }[] = [];
    const place1 = (from: number, to: number): void => {
      range.setStart(node, from);
      range.setEnd(node, to);
      const rects = [...range.getClientRects()].filter((r) => r.width > 0);
      if (rects.length > 1 && to - from > 1 && rects.some((r) => Math.abs(r.top - rects[0]!.top) > 1)) {
        // A long word that goes on in the next line.
        for (let at = from; at < to; ) {
          const size = String.fromCodePoint(source.codePointAt(at)!).length;
          place1(at, at + size);
          at += size;
        }
        return;
      }
      const rect = rects[0];
      if (!rect) return;
      const last = lines.at(-1);
      if (last && Math.abs(last.rect.top - rect.top) < 1) {
        last.to = to;
        const left = Math.min(last.rect.left, rect.left);
        last.rect = new DOMRect(left, rect.top, Math.max(last.rect.right, rects.at(-1)!.right) - left, rect.height);
      } else {
        lines.push({ from, to, rect });
      }
    };
    for (const word of source.matchAll(keep ? /[^\n]+/g : /\S+/g)) place1(word.index, word.index + word[0].length);

    const color = toRgba(style.color);
    if (!lines.length || !color?.alpha) return;
    this.useFont(style);
    const ascent = ascentOf(style);
    const rtl = style.direction === "rtl";
    const { around } = place;
    for (const { from, to, rect } of lines) {
      let text = cleanText(source.slice(from, to));
      if (!keep) text = text.replace(/\s+/g, " ");
      if (style.textTransform === "uppercase") text = text.toUpperCase();
      else if (style.textTransform === "lowercase") text = text.toLowerCase();
      else if (style.textTransform === "capitalize") text = text.replace(/(^|\s)(\S)/g, (_, gap: string, c: string) => gap + c.toUpperCase());
      const b = this.box(rect, place);
      const el = this.add(out, "text", {
        x: rtl ? b.x + b.width : b.x,
        y: b.y + ascent,
        fill: color.hex,
        "fill-opacity": color.alpha < 1 ? color.alpha : around && around.fillOpacity !== "1" ? "1" : null,
        ...fontAttributes(style.fontFamily, isPageFont),
        "font-size": style.fontSize,
        "font-weight": style.fontWeight === "400" && !around ? null : style.fontWeight,
        "font-style": style.fontStyle === "normal" && !around ? null : style.fontStyle,
        "letter-spacing": style.letterSpacing === "normal" ? null : style.letterSpacing,
        "text-decoration": place.lines || null,
        // Another font on another computer still fills the same room.
        textLength: b.width,
        direction: rtl ? "rtl" : null,
        stroke: around && around.stroke !== "none" ? "none" : null,
        "text-anchor": around && around.textAnchor !== "start" ? "start" : null,
        "dominant-baseline": around && around.dominantBaseline !== "auto" ? "auto" : null,
      });
      if (keep) el.setAttributeNS(XML_NS, "xml:space", "preserve");
      el.textContent = text;
    }
  }

  /** An SVG that is the whole drawing. Returns the part of it that holds something. */
  wholeSvg(svg: SVGSVGElement, fit: boolean): Box {
    const style = getComputedStyle(svg);
    const out = this.add(this.root, "g");
    this.writeStyles(out, style, null, "svg");
    out.removeAttribute("clip-path");
    if (!fit) {
      this.svgChildren(svg, out, style, false);
      const view = svg.viewBox.baseVal;
      if (view && view.width > 0 && view.height > 0) return view;
      return { x: 0, y: 0, width: svg.width.baseVal.value, height: svg.height.baseVal.value };
    }
    // The first group is what the reader drags and zooms.
    const content = svg.querySelector<SVGGElement>(":scope > g") ?? svg;
    this.svgChildren(svg, out, style, false);
    if (content !== svg) [...out.children].find((c) => c.localName === "g")?.removeAttribute("transform");
    return content.getBBox();
  }

  /** An HTML element as it stands on the page. */
  region(el: HTMLElement): Box {
    const rect = el.getBoundingClientRect();
    // The page may be zoomed; the file has the size it was designed at.
    const scale = el.offsetWidth ? rect.width / el.offsetWidth : 1;
    const place: Place = { toLocal: new DOMMatrix().scale(1 / scale).translate(-rect.left, -rect.top), around: null, lines: "" };
    for (const child of el.children) this.html(child, this.root, place);
    let { x, y } = { x: 0, y: 0 };
    let right = rect.width / scale;
    let bottom = rect.height / scale;
    for (const b of this.extent) {
      x = Math.min(x, b.x);
      y = Math.min(y, b.y);
      right = Math.max(right, b.x + b.width);
      bottom = Math.max(bottom, b.y + b.height);
    }
    return { x, y, width: right - x, height: bottom - y };
  }

  hasDrawing(): boolean {
    return !!this.root.querySelector("path,rect,circle,ellipse,line,polyline,polygon,text,image,use");
  }
}

/** The SVG that is the whole drawing, when the viewer says there is one. */
function markedSvg(el: Element): { svg: SVGSVGElement; fit: boolean } | null {
  if (el instanceof SVGSVGElement) return { svg: el, fit: false };
  const marked = el.matches(`[${VISUAL_SVG_ATTR}]`) ? el : el.querySelector(`[${VISUAL_SVG_ATTR}]`);
  const svg = marked instanceof SVGSVGElement ? marked : marked?.querySelector("svg");
  return svg ? { svg, fit: marked!.getAttribute(VISUAL_SVG_ATTR) === "fit" } : null;
}

export async function drawVisual(el: Element): Promise<Drawing> {
  const drawer = new Drawer();
  const marked = markedSvg(el);
  const box = marked ? drawer.wholeSvg(marked.svg, marked.fit) : drawer.region(el as HTMLElement);
  const width = Math.ceil(box.width + PADDING * 2);
  const height = Math.ceil(box.height + PADDING * 2);
  if (!drawer.hasDrawing() || !(box.width > 0) || !(box.height > 0)) throw new Error("There is nothing drawn in it.");

  const { root } = drawer;
  if (!root.querySelector("[marker-mid]")) for (const marker of [...root.querySelectorAll("marker")]) marker.remove();
  const [x, y] = [box.x - PADDING, box.y - PADDING];
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  root.setAttribute("viewBox", [x, y, width, height].map(round).join(" "));
  const back = drawer.add(root, "rect", { x, y, width, height, fill: backgroundOf(marked?.svg ?? el) });
  root.insertBefore(back, root.firstChild);

  await Promise.all(drawer.pending);
  const css = await fontCss(drawer.fonts.values());
  if (css) {
    const style = drawer.add(root, "style");
    style.textContent = css;
    root.insertBefore(style, back);
  }
  return { svg: new XMLSerializer().serializeToString(drawer.doc), width, height };
}

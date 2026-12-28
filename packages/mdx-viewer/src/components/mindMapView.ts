// Draws a mind map with markmap, and fits it only while it can be seen.
//
// markmap fits a map by the size of its <svg>. In a folded section or a tab
// that is not shown that size is 0 x 0: the scale it works out is 0, dividing
// by it gives NaN, and the page gets "translate(NaN,NaN) scale(NaN)". The
// nodes, measured while hidden, have no size either. So a fit that comes while
// the map has no size waits until it has one.

/** What this file uses of markmap's `Markmap`. */
export interface MindMapView {
  /** d3's zoom. By default it reads the size of the <svg> by itself, at every step. */
  zoom: { extent(of: () => [[number, number], [number, number]]): unknown };
  setData(root: unknown): Promise<void>;
  renderData(): Promise<void>;
  fit(maxScale?: number): Promise<unknown>;
  rescale(factor: number): Promise<unknown>;
  destroy(): void;
}

export type MindMapClass = new (svg: SVGSVGElement, options: Record<string, unknown>) => MindMapView;

/** As markmap's own `Markmap.create`, for a map that may be hidden now or later. */
export function drawMindMap(Markmap: MindMapClass, svg: SVGSVGElement, options: Record<string, unknown>, root: unknown): MindMapView {
  const map = new Markmap(svg, options);
  const size = (): { width: number; height: number } => svg.getBoundingClientRect();
  const hidden = (): boolean => {
    const { width, height } = size();
    return !(width > 0 && height > 0);
  };

  // A map can be hidden in the middle of the move to its new place, so the
  // size zooming works with is never 0.
  map.zoom.extent(() => {
    const { width, height } = size();
    return [[0, 0], [Math.max(1, width), Math.max(1, height)]];
  });

  let gone = false;
  let waiting = false;
  const fit = map.fit.bind(map);
  map.fit = async (maxScale) => {
    waiting = hidden();
    if (!waiting && !gone) await fit(maxScale);
  };

  const shown = new ResizeObserver(() => {
    if (!waiting || hidden()) return;
    waiting = false;
    // The nodes had no size while hidden: measure them again first.
    void map.renderData().then(() => map.fit());
  });
  shown.observe(svg);

  const destroy = map.destroy.bind(map);
  map.destroy = () => {
    gone = true;
    shown.disconnect();
    destroy();
  };

  void map.setData(root).then(() => map.fit());
  return map;
}

/** A markmap plugin, as far as offlinePlugins reads it. */
export interface MindMapPlugin {
  name: string;
  config?: { preloadScripts?: unknown[] };
}

/** The page global each script-loading plugin looks for first. Filemark sets
 *  `window.katex` itself (MindMap.tsx) before it reads a map. */
const OWN_GLOBAL: Record<string, string> = { katex: "katex" };

/**
 * markmap's plugins that never fetch a script from the web. In the browser,
 * markmap's code-colour (hljs) and maths (katex) plugins load their library
 * from cdn.jsdelivr.net the first time a map has code or maths, unless it is
 * already on the page. Filemark loads nothing from the web (its content rules
 * block it, and the failed load ends as "Uncaught (in promise) #<Event>"), so
 * such a plugin is kept only when its library is already there. Without
 * hljs, code in a map is shown plain.
 */
export function offlinePlugins<P extends MindMapPlugin>(plugins: readonly P[], page: object): P[] {
  return plugins.filter((p) => {
    if (!p.config?.preloadScripts?.length) return true;
    const own = OWN_GLOBAL[p.name];
    return own !== undefined && (page as Record<string, unknown>)[own] != null;
  });
}

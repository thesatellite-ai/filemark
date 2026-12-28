// A mind map never loads a script from the web: markmap's browser build
// fetches highlight.js (and KaTeX) from a CDN when a map has code or maths and
// the library is not on the page. Filemark's content rules block that and the
// failed load ends as "Uncaught (in promise) #<Event>".
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import { offlinePlugins, type MindMapPlugin } from "./mindMapView";

// The build the apps bundle ("browser" in markmap-lib's exports).
const require = createRequire(import.meta.url);
const browserBuild = pathToFileURL(join(dirname(require.resolve("markmap-lib/package.json")), "dist/browser/index.mjs")).href;
type Lib = { Transformer: new (p?: MindMapPlugin[]) => { transform(md: string): { root: unknown } }; builtInPlugins: MindMapPlugin[] };

const MAP = ["# Plan", "## Code", "```js", "const cedar = 1;", "```", "## Maths", "$$x^2$$", "## Alice"].join("\n");

const g = globalThis as { window?: object; document?: unknown; Node?: unknown };
afterEach(() => {
  delete g.window;
  delete g.document;
  delete g.Node;
});

/** A page just big enough for markmap to add a <link> or <script>; every
 *  element and address it makes is written down instead. */
function page(withKatex: boolean): { made: string[] } {
  const made: string[] = [];
  const el = (tag: string) => {
    made.push(tag);
    return new Proxy({ setAttribute: (_: string, v: unknown) => made.push(String(v)), append() {}, appendChild() {} } as Record<string, unknown>, {
      set: (t, k, v) => ((t[k as string] = v), typeof v === "string" && made.push(v), true),
    });
  };
  g.Node = class {};
  g.window = withKatex ? { katex: { renderToString: (s: string) => `<k>${s}</k>` } } : {};
  g.document = { createElement: el, createElementNS: (_: string, t: string) => el(t), createTextNode: () => ({}), createDocumentFragment: () => el("#fragment"), head: el("head"), body: el("body"), querySelector: () => null };
  made.length = 0;
  return { made };
}

it("keeps only plugins whose library is already on the page", async () => {
  const { builtInPlugins } = (await import(browserBuild)) as Lib;
  const names = (p: MindMapPlugin[]) => p.map((x) => x.name);
  // markmap's own list asks for scripts: hljs and katex.
  expect(builtInPlugins.filter((p) => p.config?.preloadScripts?.length).map((p) => p.name).sort()).toEqual(["hljs", "katex"]);
  expect(names(offlinePlugins(builtInPlugins, {}))).not.toContain("hljs");
  expect(names(offlinePlugins(builtInPlugins, {}))).not.toContain("katex");
  expect(names(offlinePlugins(builtInPlugins, { katex: {} }))).toContain("katex");
  expect(names(offlinePlugins(builtInPlugins, { katex: {} }))).not.toContain("hljs");
  // Everything that loads nothing stays.
  expect(offlinePlugins(builtInPlugins, {}).length).toBe(builtInPlugins.length - 2);
});

it("reading a map with code and maths makes no script element", async () => {
  const { Transformer, builtInPlugins } = (await import(browserBuild)) as Lib;
  for (const withKatex of [true, false]) {
    const { made } = page(withKatex);
    const { root } = new Transformer(offlinePlugins(builtInPlugins, g.window!)).transform(MAP);
    await new Promise((r) => setTimeout(r, 20));
    expect(made, `katex on page: ${withKatex}`).toEqual([]);
    expect(JSON.stringify(root)).toContain("cedar");
  }
  // markmap's full list does try to load a script here (so this test can see it).
  const { made } = page(true);
  new Transformer(builtInPlugins).transform(MAP);
  await new Promise((r) => setTimeout(r, 20));
  expect(made.some((v) => v.includes("cdn.jsdelivr.net"))).toBe(true);
});

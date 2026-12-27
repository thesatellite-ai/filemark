/**
 * The Shiki highlighter itself: engine + themes + grammar registry. Runs ONLY
 * inside the highlight Web Worker (shiki.worker.ts) — never on the page's main
 * thread — because tokenizing is synchronous and some grammar regexes backtrack
 * exponentially on ordinary input (see the Go incident in shiki.ts). A worker
 * stuck inside one regex exec can be terminated; the main thread cannot.
 *
 * Engine: the JavaScript regex engine (not WASM Oniguruma) — keeps us off
 * `wasm-unsafe-eval` in the MV3 extension CSP.
 *
 * ⚠️ shiki MUST stay >= 4.8.2 — DO NOT DOWNGRADE. Older versions backtracked
 * without end on ordinary Go code (4.3 on one-line structs, <= 2.5 on far more).
 * The worker deadline is the real guard, but those blocks would turn plain again.
 */

import type { HighlighterCore } from "shiki/core";
import { createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import githubLight from "shiki/themes/github-light.mjs";
import githubDark from "shiki/themes/github-dark.mjs";
import type { ShikiTheme } from "./shikiProtocol";

type LangLoader = () => Promise<{ default: unknown }>;

/** Fence-language alias → grammar loader. Unknown languages render as `text`. */
export const LANGS: Record<string, LangLoader> = {
  typescript: () => import("shiki/langs/typescript.mjs"),
  ts: () => import("shiki/langs/typescript.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  js: () => import("shiki/langs/javascript.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsonc: () => import("shiki/langs/jsonc.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  scss: () => import("shiki/langs/scss.mjs"),
  bash: () => import("shiki/langs/bash.mjs"),
  shell: () => import("shiki/langs/shellscript.mjs"),
  sh: () => import("shiki/langs/shellscript.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
  yml: () => import("shiki/langs/yaml.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  md: () => import("shiki/langs/markdown.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  py: () => import("shiki/langs/python.mjs"),
  go: () => import("shiki/langs/go.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  rs: () => import("shiki/langs/rust.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  java: () => import("shiki/langs/java.mjs"),
  c: () => import("shiki/langs/c.mjs"),
  cpp: () => import("shiki/langs/cpp.mjs"),
  php: () => import("shiki/langs/php.mjs"),
  ruby: () => import("shiki/langs/ruby.mjs"),
  rb: () => import("shiki/langs/ruby.mjs"),
  swift: () => import("shiki/langs/swift.mjs"),
  kotlin: () => import("shiki/langs/kotlin.mjs"),
};

export const PLAINTEXT = "text";

let highlighterPromise: Promise<HighlighterCore> | null = null;
const loaded = new Set<string>();
/** Grammars that have tokenized something, so their main rules are compiled. */
const used = new Set<string>();

function getHighlighter(): Promise<HighlighterCore> {
  highlighterPromise ??= createHighlighterCore({
    themes: [githubLight, githubDark],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighterPromise;
}

/** Load `lang`'s grammar if we know it; resolve to the name to tokenize with. */
export async function ensureLang(lang: string): Promise<string> {
  const hl = await getHighlighter();
  const normalized = (lang || PLAINTEXT).toLowerCase();
  if (loaded.has(normalized)) return normalized;
  const loader = LANGS[normalized];
  if (!loader) return PLAINTEXT;
  try {
    const mod = await loader();
    await hl.loadLanguage(
      mod.default as Parameters<HighlighterCore["loadLanguage"]>[0],
    );
    loaded.add(normalized);
    return normalized;
  } catch {
    return PLAINTEXT;
  }
}

/**
 * Load everything a block needs, then hand back a SYNCHRONOUS tokenize thunk.
 * Split in two so the worker can announce "start" between the async load and
 * the (possibly unbounded) sync tokenize.
 *
 * Rules are compiled the first time they are needed, which makes a grammar's
 * first block about 100 times slower than the next. One word compiles the main
 * rules here, before "start"; its time says how slow the rest will be on this
 * machine right now.
 */
export async function prepare(
  lang: string,
  theme: ShikiTheme,
): Promise<{ tokenize: (code: string) => string; firstUseMs?: number }> {
  const hl = await getHighlighter();
  const resolved = await ensureLang(lang);
  const tokenize = (code: string): string => {
    try {
      return hl.codeToHtml(code, { lang: resolved, theme });
    } catch {
      return hl.codeToHtml(code, { lang: PLAINTEXT, theme });
    }
  };
  if (used.has(resolved)) return { tokenize };
  used.add(resolved);
  const before = performance.now();
  tokenize("x");
  return { tokenize, firstUseMs: performance.now() - before };
}

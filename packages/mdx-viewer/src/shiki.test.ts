/// <reference types="node" />
/**
 * Regression: one pathological code block must not freeze the page.
 *
 * Shiki 4.3's Go grammar backtracked exponentially inside a single RegExp exec on
 * struct fields followed by a comment/quote (see shiki.ts); 4.8.2 has a rule that
 * doesn't, so those blocks must now come out coloured. Any other grammar can still
 * have such a rule, so the deadline is tested with a regex that never ends, run
 * where the grammar's would be. These tests drive the REAL path — `highlight()` → HighlightPool → the worker bundle built from
 * src/shiki.worker.ts (same tsup settings as the shipped dist/shiki.worker.js) —
 * with the worker hosted on node `worker_threads` instead of a DOM Worker.
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Worker as NodeWorker } from "node:worker_threads";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "tsup";
import { highlight, highlightRuns, setHighlightWorkerFactory } from "./shiki";
import type { WorkerLike } from "./shikiPool";
import type { FromWorker as FromWorkerMsg } from "./shikiProtocol";

// A block with this text gets stuck in the worker, inside one RegExp exec.
const RUNAWAY = "runaway-block";

// Runs the classic-script worker bundle in a node worker with a DOM-ish `self`.
// The runaway block announces its start as the bundle does, then never returns.
const BOOT = `
const { parentPort, workerData } = require("node:worker_threads");
const fs = require("node:fs");
const vm = require("node:vm");
globalThis.self = globalThis;
globalThis.postMessage = (m) => parentPort.postMessage(m);
parentPort.on("message", (d) => {
  if (d.type === "highlight" && d.code.includes("${RUNAWAY}")) {
    parentPort.postMessage({ type: "start", id: d.id });
    /^(a+)+$/.exec("a".repeat(60) + "!");
  }
  if (globalThis.onmessage) globalThis.onmessage({ data: d });
});
vm.runInThisContext(fs.readFileSync(workerData.file, "utf8"));
`;

function nodeWorker(file: string): WorkerLike {
  const w = new NodeWorker(BOOT, { eval: true, workerData: { file } });
  const like: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (m) => w.postMessage(m),
    terminate: () => void w.terminate(),
  };
  w.on("message", (data: FromWorkerMsg) => like.onmessage?.({ data }));
  w.on("error", (e: Error) => like.onerror?.(e));
  return like;
}

// The trigger and control fences live in the regression doc so the sample a
// human opens in the extension and the sample this test runs cannot drift.
// Fences are keyed by their info string: ```go freeze / ```go colour.
const REGRESSION_MD = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../examples/regressions/code-highlight-freeze.md",
);

function fences(kind: "freeze" | "colour"): string[] {
  const md = readFileSync(REGRESSION_MD, "utf8");
  const re = new RegExp("^```go " + kind + "\\n([\\s\\S]*?)\\n```$", "gm");
  return [...md.matchAll(re)].map((m) => m[1]);
}

const FREEZE = fences("freeze");
const COLOUR = fences("colour");
const [BAD_GO, BAD_GO_16A] = FREEZE;
const [GOOD_GO] = COLOUR;

let outDir = "";

beforeAll(async () => {
  outDir = mkdtempSync(path.join(tmpdir(), "fm-shiki-worker-"));
  await build({
    config: false,
    silent: true,
    entry: { "shiki.worker": path.join(path.dirname(fileURLToPath(import.meta.url)), "shiki.worker.ts") },
    outDir,
    format: ["iife"],
    platform: "browser",
    target: "es2022",
    noExternal: [/.*/],
    dts: false,
    minify: true,
    outExtension: () => ({ js: ".js" }),
  });
  const file = path.join(outDir, "shiki.worker.js");
  setHighlightWorkerFactory(() => nodeWorker(file));
}, 60_000);

afterAll(() => {
  setHighlightWorkerFactory(null);
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

const isColoured = (html: string) =>
  !html.includes("fv-shiki-plain") && /style="color:#/i.test(html);

describe("shiki highlighting off the main thread", () => {
  it("reads the regression fences from examples/regressions", () => {
    expect(FREEZE.length).toBeGreaterThanOrEqual(5);
    expect(COLOUR.length).toBeGreaterThanOrEqual(1);
    expect(BAD_GO).toContain('From SettingsScope /* or "process" */ }');
    expect(BAD_GO_16A).toContain("aaaaaaaaaaaaaaaa b; c d; e f /* x */");
  });

  it("colours the control Go block", async () => {
    const html = await highlight(GOOD_GO, "go", true);
    expect(isColoured(html)).toBe(true);
  }, 30_000);

  it("colours the two core triggers in under 2s", async () => {
    const t0 = performance.now();
    const out = await Promise.all([highlight(BAD_GO, "go", true), highlight(BAD_GO_16A, "go", false)]);
    expect(performance.now() - t0).toBeLessThan(2000);
    for (const html of out) expect(isColoured(html)).toBe(true);
  }, 30_000);

  it("colours every trigger fence in the regression doc", async () => {
    // Fresh theme so nothing comes from the cache filled above.
    const t0 = performance.now();
    const out = await Promise.all(FREEZE.map((code) => highlight(code, "go", false)));
    expect(performance.now() - t0).toBeLessThan(5000);
    for (const html of out) expect(isColoured(html)).toBe(true);
  }, 30_000);

  it("answers where the colours are, the same ones as in the HTML", async () => {
    const [html, colours] = await Promise.all([highlight(GOOD_GO, "go", true), highlightRuns(GOOD_GO, "go", true)]);
    const { fg, styles, runs } = colours!;
    // Every coloured piece of the HTML, by its text, in order.
    const spans = [...html.matchAll(/<span style="color:(#\w+)[^"]*">([^<]*)<\/span>/g)]
      .map(([, color, text]) => [color.toLowerCase(), text.replace(/&#x3C;/g, "<").replace(/&#x26;/g, "&").trim()])
      .filter(([color, text]) => text && color !== fg.toLowerCase());
    const pieces: string[][] = [];
    for (let i = 0; i < runs.length; i += 3) pieces.push([styles[runs[i + 2]].color.toLowerCase(), GOOD_GO.slice(runs[i], runs[i + 1]).trim()]);
    expect(pieces.length).toBeGreaterThan(5);
    expect(pieces).toEqual(spans);
  }, 30_000);

  it("answers what is bold and what is underlined, also in the normal colour", async () => {
    const code = "Plain and **bold** and [here](https://example.com)\n";
    const { styles, runs } = (await highlightRuns(code, "markdown", false))!;
    const texts = (look: "bold" | "underline"): string => {
      let out = "";
      for (let i = 0; i < runs.length; i += 3) if (styles[runs[i + 2]][look]) out += `${code.slice(runs[i], runs[i + 1])} `;
      return out;
    };
    expect(texts("bold")).toContain("bold");
    expect(texts("bold")).not.toContain("here");
    expect(texts("underline")).toBe("here https://example.com ");
  }, 30_000);

  it("a piece of a code fence is not coloured as Markdown when the fence's first line goes before it", async () => {
    const fence = "```sh\n";
    const code = "# a comment, not a heading\n";
    const coloured = async (text: string, from: number): Promise<number> => {
      const { runs } = (await highlightRuns(text, "markdown", false))!;
      return runs.filter((end, i) => i % 3 === 1 && end > from).length;
    };
    expect(await coloured(code, 0)).toBeGreaterThan(0);
    expect(await coloured(fence + code, fence.length)).toBe(0);
  }, 30_000);

  it("falls back to plain text for blocks that never finish, and colours the ones behind them", async () => {
    const stuck = [1, 2, 3, 4, 5].map((n) => `x := "${RUNAWAY} ${n}" /* <b> */`);
    const t0 = performance.now();
    // The good block is sent last, so it waits behind the stuck ones.
    const out = await Promise.all([...stuck, GOOD_GO + "\n// queued"].map((code) => highlight(code, "go", true)));
    const good = out.pop() ?? "";
    // 2 workers, ~0.75 s deadline each: a handful of runaway blocks settle in
    // a few seconds instead of minutes-to-hours.
    expect(performance.now() - t0).toBeLessThan(5000);
    for (const html of out) {
      expect(html).toContain("fv-shiki-plain");
      expect(html).toContain("/* &lt;b&gt; */");
    }
    expect(isColoured(good)).toBe(true);
  }, 30_000);

  it("keeps colouring after workers were recycled", async () => {
    const html = await highlight(GOOD_GO + "\n// again", "go", false);
    expect(isColoured(html)).toBe(true);
  }, 30_000);
});

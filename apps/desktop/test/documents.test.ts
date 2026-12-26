import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

// Difficult documents must open: drawn, or stopped with an error the window
// shows in the document's place, never a frozen window. Each one is drawn by
// the markdown parser the viewer uses (GFM, line breaks, raw HTML) in a child
// process that is stopped after a time limit, so a freeze fails the test
// instead of hanging it.

/** Child mode: draw one file, print what came out, and stop. */
const CHILD = "FM_DRAW_DOCUMENT";
if (process.env[CHILD]) {
  const text = readFileSync(process.env[CHILD]!, "utf8");
  const started = performance.now();
  const cpu = process.cpuUsage();
  let result: { ok: true; cells: number; chars: number } | { ok: false; error: string };
  try {
    const html = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm, remarkBreaks], rehypePlugins: [rehypeRaw] }, text));
    result = { ok: true, cells: html.split("<td").length - 1, chars: html.length };
  } catch (error) {
    result = { ok: false, error: (error as Error).message };
  }
  // CPU time counts only this process's work, so a busy machine barely moves it.
  const used = process.cpuUsage(cpu);
  process.stdout.write(JSON.stringify({ ...result, ms: Math.round(performance.now() - started), cpuMs: Math.round((used.user + used.system) / 1000) }));
  process.exit(0);
}

/** Only a stop for a real freeze: the shared test machine is often busy, so
 *  speed is checked by growth below, not by this clock. */
const LIMIT_MS = 120_000;

const table = (rows: number, cols: number): string =>
  `# Table\n\n| ${Array.from({ length: cols }, (_, i) => `c${i}`).join(" | ")} |\n|${"---|".repeat(cols)}\n` +
  Array.from({ length: rows }, (_, r) => `| ${Array.from({ length: cols }, (_, i) => String(r * i)).join(" | ")} |\n`).join("");

/** A fixed byte pattern that is not text. */
const noise = (length: number): Buffer => Buffer.from(Array.from({ length }, (_, i) => (i * 7919 + 13) % 256));

const DOCUMENTS: Record<string, string | Buffer> = {
  "long-line.md": `# Long line\n\n${Array.from({ length: 120_000 }, (_, i) => `word${i}`).join(" ")}\n`,
  "long-word.md": `# Long word\n\n${"x".repeat(300_000)}\n`,
  "bad-front-matter.md": "---\ntitle: [unclosed\nkey: : : bad\n  - list: {open\n\n# After it\n\nText.\n",
  "front-matter-only.md": "---\ntitle: Only\n---\n",
  "unclosed-components.mdx": '# Unclosed\n\n<Callout type="info">\nNo end tag.\n\n<Tabs>\n<Tab title="One">\nStill open\n\n<Datagrid>\n| a | b |\n',
  "unclosed-html.md": '# Unclosed\n\n<Callout type="warn">\nOpen\n\n<div><span><b>never closed\n\n```js\nconst x = 1;\n',
  "deep-quotes.md": `# Deep quotes\n\n${">".repeat(1000)} deep\n`,
  "deep-lists.md": `# Deep lists\n\n${Array.from({ length: 400 }, (_, i) => `${"  ".repeat(i)}- level ${i}\n`).join("")}`,
  "deep-html.md": `# Deep html\n\n${"<div>".repeat(3000)}inside${"</div>".repeat(3000)}\n`,
  "bad-mermaid.md": "# Bad mermaid\n\n```mermaid\ngraph TD; A-->>>;;; B[[[\n```\n",
  "bad-math.md": `# Bad math\n\n$$\n\\frac{1}{\n$$\n\nInline $\\sqrt{$ and $${"{".repeat(500)}$\n`,
  "empty.md": "",
  "spaces-only.md": "   \n\n\t\n",
  "binary.md": noise(200_000),
  "nul-bytes.md": `# Nul\n\n${"\0".repeat(1000)}\ntext\n`,
  "mixed-endings.md": "# Mixed\r\n\r\nLine one\rLine two\nLine three\r\n\r- a\r\n- b\n- c\r\r## End\r\n",
  "many-footnotes.md": `# Footnotes\n\n${Array.from({ length: 3000 }, (_, i) => `Text[^${i}] `).join("")}\n\n${Array.from({ length: 3000 }, (_, i) => `[^${i}]: note ${i}\n`).join("")}`,
  "unicode.md": `# Unicode\n\n\u202eright to left\u202c, zero\u200bwidth, ${"\u0301".repeat(5000)} combining\n`,
  "table-12000.md": table(400, 30),
  "table-36000.md": table(120, 300),
};

/** Documents that may stop with an error; the window shows it in their place. */
const MAY_FAIL = new Set(["deep-html.md"]);

const dir = mkdtempSync(join(tmpdir(), "fm-documents-"));

interface Drawn {
  ok: boolean;
  cells?: number;
  error?: string;
  ms: number;
  cpuMs: number;
}

function draw(name: string, body: string | Buffer): Drawn {
  const path = join(dir, name);
  writeFileSync(path, body);
  const run = spawnSync(process.execPath, [__filename], { env: { ...process.env, [CHILD]: path }, timeout: LIMIT_MS, encoding: "utf8" });
  assert.equal(run.error, undefined, `${name} did not finish within ${LIMIT_MS / 1000} s`);
  return JSON.parse(run.stdout) as Drawn;
}

for (const [name, body] of Object.entries(DOCUMENTS)) {
  test(`${name} opens without freezing`, () => {
    const result = draw(name, body);
    if (!MAY_FAIL.has(name)) assert.ok(result.ok, `${name} failed: ${result.error}`);
    // A big table stays a table: every cell is drawn.
    const cells = /^table-(\d+)\.md$/.exec(name);
    if (cells) assert.equal(result.cells, Number(cells[1]));
  });
}

// The table freeze grew with the square of the cells. Four times the cells may
// take about four times as long; the old parser took about thirty times. The
// time is the drawing process's CPU time, the two sizes are drawn in turns and
// each keeps its fastest try, so a busy machine slows both alike.
test("a table with four times the cells takes about four times as long", (t) => {
  const SMALL = 300;
  const BIG = SMALL * 4;
  const best = { [SMALL]: Infinity, [BIG]: Infinity };
  for (let turn = 0; turn < 3; turn++) {
    for (const rows of [SMALL, BIG]) {
      const result = draw(`growth-${rows}.md`, table(rows, 30));
      assert.equal(result.cells, rows * 30);
      best[rows] = Math.min(best[rows]!, result.cpuMs);
    }
  }
  const small = best[SMALL]!;
  const big = best[BIG]!;
  t.diagnostic(`CPU time: 9,000 cells ${small} ms, 36,000 cells ${big} ms`);
  assert.ok(big < small * 8 + 200, `9,000 cells took ${small} ms and 36,000 cells ${big} ms of CPU: more than eight times as long`);
});

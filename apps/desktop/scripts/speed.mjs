// Measures every row of "Smooth: what it means in numbers" against a test
// build, with a made-up project of 5,000 documents and one of 1 MB. Prints
// each limit and the measured value, and fails when one is over. Takes about a
// minute. Never started automatically: run it by hand on a quiet Mac; a run
// at high load is marked as not reliable.
//
//   node scripts/package.mjs --test-build --out /tmp/fm-speed-app
//   node scripts/speed.mjs --app /tmp/fm-speed-app/mac-arm64/Filemark.app
//
// The app runs headless (no window on screen) with its own fresh data folder
// in the temp folder, so it never touches the user's projects or clipboard.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { cpus, loadavg, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { checkFreshPackages } from "./freshPackages.mjs";

// --work DIR: where the made-up project and the app's data go (default: a new
// temp folder). --keep leaves them there afterwards.
const { values } = parseArgs({ options: { app: { type: "string" }, port: { type: "string" }, work: { type: "string" }, keep: { type: "boolean" } } });
if (!values.app) throw new Error("Which app? --app PATH/Filemark.app (a --test-build)");
const APP = resolve(values.app);
// Packing refuses old pages; this catches packages changed after packing.
checkFreshPackages(join(APP, "Contents/Resources/app.asar"));
const PORT = Number(values.port ?? 9479);
/** Rows the run reports when nothing breaks. */
const ROWS = 20;
/** How many times a quick action is measured; its median is compared. */
const RUNS = 5;

if (values.work) mkdirSync(values.work, { recursive: true });
const work = mkdtempSync(join(values.work ? resolve(values.work) : tmpdir(), "filemark-speed-"));
const HOME = join(work, "home");
const DOCS = join(work, "docs");
const env = { ...process.env, FILEMARK_HOME: HOME, FILEMARK_HEADLESS: "1" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const round = (n) => Math.round(n);
/** Above this one-minute load the Mac is busy with other work and the times
 *  say more about that work than about the app. */
const BUSY_LOAD = cpus().length / 2;
const loadNow = () => loadavg()[0];

// ---- The made-up project ---------------------------------------------------

function makeDocs() {
  for (let i = 0; i < 5000; i++) {
    const dir = join(DOCS, `part${String(Math.floor(i / 100)).padStart(2, "0")}`);
    if (i % 100 === 0) mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `doc${String(i).padStart(4, "0")}.md`), `# Doc ${i}\n\nAbout topic ${i % 37}.\n\n- [ ] task ${i}\n`);
  }
  const section = (n) =>
    `## Section ${n}\n\n${"A line of plain text that makes this section long enough to read. ".repeat(12)}\n\n- one\n- two\n- [ ] a task\n\n| a | b |\n|---|---|\n| ${n} | x |\n\n`;
  /** Whole sections up to `bytes`, never over it. */
  const sections = (bytes) => {
    let text = "";
    for (let n = 1; text.length + section(n).length <= bytes; n++) text += section(n);
    return text;
  };
  // "A normal document" is up to 100 KB: the largest one is measured.
  writeFileSync(join(DOCS, "normal.md"), `# Normal\n\n${sections(100_000 - 12)}`);
  writeFileSync(join(DOCS, "big.md"), `# Big\n\n${sections(1_000_000)}`);
}

// ---- The app and its command line -----------------------------------------

let app = null;
function startApp() {
  app = spawn(join(APP, "Contents/MacOS/Filemark"), ["--background", `--remote-debugging-port=${PORT}`], { env, stdio: "ignore", cwd: DOCS });
}
function cli(...args) {
  const started = performance.now();
  const out = execFileSync(join(APP, "Contents/Resources/bin/filemark"), args, { env, cwd: DOCS, encoding: "utf8" });
  return { out, ms: performance.now() - started };
}
async function stopApp() {
  if (!app) return;
  const gone = new Promise((r) => app.once("exit", r));
  try {
    cli("app", "quit");
  } catch {
    app.kill();
  }
  await Promise.race([gone, sleep(5000)]);
  app = null;
}

/** A page of the app over the Chrome DevTools Protocol. */
class Page {
  static async find(test, timeout = 15_000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const targets = await fetch(`http://127.0.0.1:${PORT}/json`).then((r) => r.json(), () => []);
      for (const target of targets.filter((t) => t.type === "page")) {
        const page = await Page.open(target.webSocketDebuggerUrl);
        if (await page.eval(test)) return page;
        page.close();
      }
      await sleep(20);
    }
    throw new Error(`No page where ${test}`);
  }
  static async open(url) {
    const ws = new WebSocket(url);
    await new Promise((r, j) => (ws.addEventListener("open", r), ws.addEventListener("error", j)));
    return new Page(ws);
  }
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
  }
  call(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve) => {
      const on = (e) => {
        const m = JSON.parse(e.data);
        if (m.id !== id) return;
        this.ws.removeEventListener("message", on);
        resolve(m.result ?? m);
      };
      this.ws.addEventListener("message", on);
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result?.value;
  }
  close() {
    this.ws.close();
  }
}

/** Helpers put into the page once: frames, waiting, keys and the palette. */
const PAGE_HELPERS = `window.__speed = {
  frame: () => new Promise((r) => requestAnimationFrame(() => setTimeout(r))),
  async until(test, timeout = 10000) {
    const end = performance.now() + timeout;
    while (!test()) {
      if (performance.now() > end) throw new Error("timed out: " + test);
      await new Promise((r) => requestAnimationFrame(r));
    }
  },
  /** Starts noting the longest pause between frames, and what probe() gives. */
  watch(probe = () => 0) {
    const w = { worst: 0, low: Infinity, high: -Infinity, on: true };
    let last = performance.now();
    const tick = () => {
      if (!w.on) return;
      const now = performance.now();
      w.worst = Math.max(w.worst, now - last);
      last = now;
      const v = probe();
      w.low = Math.min(w.low, v);
      w.high = Math.max(w.high, v);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    this.watching = w;
  },
  /** Stops watching: the longest pause and how far the probe moved. */
  stopWatch() {
    const w = this.watching;
    w.on = false;
    return { pause: w.worst, moved: w.high - w.low };
  },
  heading: () => document.querySelector("main .fv-mdx-body h1")?.textContent ?? null,
  key(code, mods = {}, target = window) {
    target.dispatchEvent(new KeyboardEvent("keydown", { code, key: code === "Enter" ? "Enter" : code === "Escape" ? "Escape" : "", bubbles: true, cancelable: true, ...mods }));
  },
  type(text) {
    const input = document.activeElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  },
  async closePalette() {
    while (document.querySelector("[cmdk-root]")) { this.key("Escape", {}, document.activeElement ?? window); await this.frame(); }
  },
  /** Search panel (⇧⌘F): types the whole word as one last key press. Returns
   *  ms until a result line with it is drawn. */
  async search(word) {
    const field = () => document.querySelector('input[aria-label="Search in all files"]');
    if (!field()) this.key("KeyF", { metaKey: true, shiftKey: true });
    await this.until(field);
    field().focus();
    const start = performance.now();
    this.type(word);
    await this.until(() => [...document.querySelectorAll('[role=tree] [role=treeitem]')].some((r) => r.textContent.includes(word)));
    await this.frame();
    return performance.now() - start;
  },
  /** Go to file: ⌘P, type, Enter. Returns ms from Enter until its heading shows. */
  async goTo(name, heading) {
    await this.closePalette();
    this.key("KeyP", { metaKey: true });
    await this.until(() => document.querySelector("[cmdk-input]"));
    this.type(name);
    await this.frame();
    await this.frame();
    const start = performance.now();
    this.key("Enter", {}, document.activeElement);
    await this.until(() => this.heading() === heading);
    await this.frame();
    return performance.now() - start;
  },
};`;

// ---- The rows ---------------------------------------------------------------

const results = [];
/** `info`: shown for comparison, never fails the run. */
function report(action, limit, measured, note = "", info = false) {
  results.push({ action, limit, measured, ok: measured <= limit, note, info });
}
/** One row; a row that breaks is reported as over, and the others go on. */
async function row(action, limit, measure, info = false) {
  try {
    const { ms, note } = await measure();
    report(action, limit, ms, note, info);
  } catch (err) {
    report(action, limit, Number.NaN, `failed: ${String(err.message ?? err).split("\n")[0]}`, info);
  }
}

const USABLE = `!!(document.querySelector("aside") && document.querySelector("[role=tab]") && document.querySelector("main .fv-mdx-body h1"))`;
const SIDEBAR_READY = `!!(document.querySelector("aside") && document.querySelectorAll("aside button").length > 10)`;

/** The line between the two sides: the separator found between the two
 *  document boxes, so a change of its label or markup does not lose it. */
const SIDE_LINE = `(() => {
  const [a, b] = [...document.querySelectorAll("[data-fv-viewer-scroll], [data-fv-pane-scroll]")].map((el) => el.getBoundingClientRect()).sort((x, y) => x.left - y.left);
  return [...document.querySelectorAll("[role=separator]")].find((el) => { const r = el.getBoundingClientRect(); return r.left >= a.right - 8 && r.right <= b.left + 8; });
})()`;
const SIDEBAR_EDGE = `document.querySelector('[role=separator][aria-label="Resize sidebar"]')`;
/** Both sides are shown, with documents of these headings (either order). */
const SIDES_SHOW = (...headings) =>
  `([...document.querySelectorAll("[data-fv-pane-scroll], [data-fv-viewer-scroll]")].map((box) => box.querySelector(".fv-mdx-body h1")?.textContent).sort().join("|") === ${JSON.stringify(headings.sort().join("|"))})`;
/** Frames in a drag: one pointer move each. */
const DRAG_FRAMES = 60;

/** Drags a line (`line`, an expression for the element) 120 px each way with
 *  real pointer input, and back. `probe` is a width the drag must change. */
async function dragLine(page, line, probe) {
  // A point where the line itself is on top: its grab zone can be partly
  // under a neighbour.
  const box = await page.eval(`(() => {
    const el = ${line};
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const y = r.top + r.height / 2;
    const x = [0, -1, -2, -3, 1, 2, 3].map((d) => r.left + r.width / 2 + d).find((x) => el.contains(document.elementFromPoint(x, y)));
    return x === undefined ? null : { x, y };
  })()`);
  if (!box) throw new Error("no line to drag, or it is covered");
  const mouse = (type, x) => page.call("Input.dispatchMouseEvent", { type, x, y: box.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
  await page.eval(`__speed.watch(() => ${probe})`);
  await mouse("mousePressed", box.x);
  for (let i = 1; i <= DRAG_FRAMES; i++) {
    await mouse("mouseMoved", box.x + Math.round(120 * Math.sin((i / DRAG_FRAMES) * 2 * Math.PI)));
    await sleep(16);
  }
  await mouse("mouseReleased", box.x);
  await sleep(50);
  const { pause, moved } = await page.eval("__speed.stopWatch()");
  if (moved < 50) throw new Error(`the drag moved it ${round(moved)} px only`);
  return { ms: pause, note: `${DRAG_FRAMES} moves, it moved ${round(moved)} px` };
}

/** Drags the shown tab over every tab of both sides and the other side's page,
 *  then lets go where nothing is dropped, so nothing changes. */
async function dragTab(page) {
  const steps = await page.eval(`(async () => {
    const dragged = document.querySelector("[role=tab][aria-selected=true]");
    const over = [...document.querySelectorAll("[role=tab]"), document.querySelector("[data-fv-pane-scroll]")].filter((el) => el && el !== dragged);
    if (!dragged || over.length < 2) throw new Error("not enough tabs to drag over");
    const dataTransfer = new DataTransfer();
    const fire = (el, type, x = 0) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientX: x, clientY: el.getBoundingClientRect().top + 5 }));
    __speed.watch();
    fire(dragged, "dragstart");
    for (let i = 0; i < ${DRAG_FRAMES}; i++) {
      const el = over[i % over.length];
      const r = el.getBoundingClientRect();
      fire(el, "dragover", r.left + r.width * (i % 2 ? 0.25 : 0.75));
      await new Promise((r) => setTimeout(r, 16));
    }
    fire(dragged, "dragend");
    await __speed.frame();
    return { ...__speed.stopWatch(), over: over.length };
  })()`);
  return { ms: steps.pause, note: `${DRAG_FRAMES} moves over ${steps.over} tabs and the other side` };
}

/** One-minute load at the start and the end. */
const loads = [];

async function main() {
  console.log(`Load average: ${loadavg().map((n) => n.toFixed(2)).join(" ")}`);
  loads.push(loadNow());
  makeDocs();

  // Set up: the project with a few tabs and a second group, then quit.
  startApp();
  await Page.find("true");
  cli("project", "add", DOCS, "--name", "Speed", "--background");
  for (const file of ["part00/doc0001.md", "part00/doc0002.md", "normal.md"]) cli("open", join(DOCS, file), "--background");
  cli("group", "add", "Other", "--file", join(DOCS, "part10/doc1000.md"), "--file", join(DOCS, "part10/doc1001.md"), "--no-open");
  await stopApp();

  // App start to a usable window (the project opens again by itself).
  const launched = Date.now();
  startApp();
  let page = await Page.find(USABLE, 20_000);
  report("App start to a usable window", 1000, Date.now() - launched);
  await page.eval(PAGE_HELPERS);

  // Command line answer when the app runs.
  const cliTimes = [];
  for (let i = 0; i < RUNS; i++) for (const args of [["status"], ["project", "show", "Speed"], ["files", "Speed"]]) cliTimes.push(cli(...args).ms);
  report("Command line answer when the app runs", 200, median(cliTimes), `median of ${cliTimes.length}, worst ${round(Math.max(...cliTimes))}`);

  // Open a project with 5,000 files.
  page.close();
  cli("project", "close", "Speed");
  const opening = Date.now();
  cli("project", "open", "Speed", "--background");
  page = await Page.find(SIDEBAR_READY, 20_000);
  report("Open a project with 5,000 files: window usable", 1000, Date.now() - opening, "includes the command line's start");
  await page.eval(PAGE_HELPERS);
  await page.eval(`__speed.until(() => ${USABLE})`);

  // Switch to an open tab.
  const tabTimes = [];
  for (let i = 0; i < RUNS; i++) {
    tabTimes.push(
      await page.eval(`(async () => {
        const tabs = [...document.querySelectorAll("[role=tab]")];
        const next = tabs.find((t) => t.getAttribute("aria-selected") !== "true");
        const before = __speed.heading();
        const start = performance.now();
        next.click();
        await __speed.until(() => __speed.heading() !== before);
        await __speed.frame();
        return performance.now() - start;
      })()`),
    );
  }
  report("Switch to an open tab", 100, median(tabTimes), `worst ${round(Math.max(...tabTimes))}`);

  // Open documents through Go to file.
  const normal = [];
  for (let i = 0; i < RUNS; i++) {
    await page.eval(`__speed.goTo("doc000${i + 3}.md", "Doc ${i + 3}")`);
    normal.push(await page.eval(`__speed.goTo("normal.md", "Normal")`));
  }
  report("Open a normal document (100 KB)", 200, median(normal), `worst ${round(Math.max(...normal))}`);
  const big = [];
  for (let i = 0; i < 3; i++) {
    await page.eval(`__speed.goTo("normal.md", "Normal")`);
    big.push(await page.eval(`__speed.goTo("big.md", "Big")`));
  }
  report("Open the 1 MB document: first screen readable", 500, median(big), `worst ${round(Math.max(...big))}`);

  // Scrolling the 1 MB document: the longest pause between frames.
  const pause = await page.eval(`(async () => {
    let el = document.querySelector("main .fv-mdx-body");
    while (el && !(el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (!el) throw new Error("nothing scrolls");
    let last = performance.now(), worst = 0;
    for (let i = 0; i < 90; i++) {
      el.scrollTop += 300;
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
    }
    return worst;
  })()`);
  report("Scrolling: longest pause", 50, pause, "1 MB document, 90 frames");

  // Dragging. A drag changes the page width, so the whole shown document is
  // laid out again on each move: the rows that count show the normal
  // document; the 1 MB ones are for comparison.
  const dragSidebar = () => dragLine(page, SIDEBAR_EDGE, `document.querySelector("aside").getBoundingClientRect().width`);
  const dragSides = () => dragLine(page, SIDE_LINE, `document.querySelector("[data-fv-pane-scroll]").getBoundingClientRect().width`);
  await row("Dragging the sidebar edge, 1 MB document", 50, dragSidebar, true);
  cli("open", join(DOCS, "normal.md"), "--side", "--background");
  await page.eval(`__speed.until(() => ${SIDES_SHOW("Big", "Normal")})`);
  await row("Dragging the line between two sides, 1 MB | 100 KB", 50, dragSides, true);
  await row("Dragging a tab: longest pause", 50, () => dragTab(page));
  cli("side", "focus", "left");
  await page.eval(`__speed.goTo("normal.md", "Normal")`);
  await page.eval(`__speed.until(() => ${SIDES_SHOW("Normal", "Normal")})`);
  await row("Dragging the line between two sides: longest pause", 50, dragSides);
  await row("Dragging the sidebar edge, two sides: longest pause", 50, dragSidebar);
  cli("side", "close");
  await page.eval(`__speed.until(() => __speed.heading() === "Normal" && !document.querySelector("[data-fv-pane-scroll]"))`);
  await row("Dragging the sidebar edge: longest pause", 50, dragSidebar);

  // Palette and Go to file: each key press until the next frame, with the
  // normal document shown (counts) and with the 1 MB one (for comparison).
  const typeKeys = () => page.eval(`(async () => {
    const times = [];
    async function typeEach(open, word) {
      await __speed.closePalette();
      await open();
      for (let i = 1; i <= word.length; i++) {
        const start = performance.now();
        __speed.type(word.slice(0, i));
        await __speed.frame();
        times.push(performance.now() - start);
      }
    }
    await typeEach(async () => { __speed.key("KeyP", { metaKey: true, shiftKey: true }); await __speed.frame(); }, "reload");
    await typeEach(async () => { __speed.key("KeyP", { metaKey: true }); await __speed.frame(); }, "doc4999");
    await __speed.closePalette();
    return times;
  })()`);
  const keys = await typeKeys();
  report("Go to file and palette: list follows each key press", 50, Math.max(...keys), `worst of ${keys.length} keys, 5,000 files, normal document`);
  await page.eval(`__speed.goTo("big.md", "Big")`);
  const bigKeys = await typeKeys();
  report("Go to file and palette, 1 MB document shown", 50, Math.max(...bigKeys), `worst of ${bigKeys.length} keys`, true);

  // Switch tab group (⌃2, ⌃1).
  const groupTimes = [];
  await page.eval(`__speed.goTo("doc0001.md", "Doc 1")`);
  for (let i = 0; i < RUNS * 2; i++) {
    groupTimes.push(
      await page.eval(`(async () => {
        const before = __speed.heading();
        const start = performance.now();
        __speed.key("Digit${i % 2 === 0 ? 2 : 1}", { ctrlKey: true });
        await __speed.until(() => __speed.heading() !== before);
        await __speed.frame();
        return performance.now() - start;
      })()`),
    );
  }
  report("Switch tab group", 150, median(groupTimes), `worst ${round(Math.max(...groupTimes))}`);

  // Search in all files: first results in the search panel, from the last key
  // press until the first result line is drawn.
  await row("Search in all files: first results", 300, async () => {
    const search = [];
    for (let i = 0; i < RUNS; i++) search.push(await page.eval(`__speed.search("topic ${20 + i}")`));
    return { ms: median(search), note: `panel, 5,000 files, waits 120 ms after the last key; worst ${round(Math.max(...search))}` };
  });

  // File saved on disk to shown in the window.
  const saved = [];
  await page.eval(`__speed.goTo("normal.md", "Normal")`);
  for (let i = 0; i < RUNS; i++) {
    const heading = `Saved ${i}`;
    const shown = page.eval(`__speed.until(() => __speed.heading() === ${JSON.stringify(heading)}).then(() => __speed.frame()).then(() => Date.now())`);
    const start = Date.now();
    writeFileSync(join(DOCS, "normal.md"), `# ${heading}\n\nChanged.\n`);
    saved.push((await shown) - start);
  }
  report("File saved on disk to shown in the window", 500, median(saved), `worst ${round(Math.max(...saved))}`);

  // Memory with 20 tabs opened and closed three times.
  const heaps = [];
  const twenty = Array.from({ length: 20 }, (_, i) => join(DOCS, `part2${Math.floor(i / 10)}/doc2${Math.floor(i / 10)}${String(i % 10).padStart(2, "0")}.md`));
  for (let round = 0; round < 3; round++) {
    for (const file of twenty) cli("open", file, "--background");
    cli("run", "close-all-tabs", "--project", "Speed");
    await sleep(300);
    await page.call("HeapProfiler.collectGarbage");
    heaps.push((await page.eval("performance.memory.usedJSHeapSize")) / 1e6);
  }
  const growth = ((heaps[2] - heaps[0]) / heaps[0]) * 100;
  report("Memory with 20 tabs opened and closed (growth, %)", 15, growth, `page heap ${heaps.map((h) => h.toFixed(1)).join(" → ")} MB`);

  // Doing nothing: processor time of every app process over 5 s.
  await sleep(2000);
  const cpu = () => {
    const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,time="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/));
    const ours = new Set([String(app.pid)]);
    for (let grew = true; grew; ) {
      grew = false;
      for (const [pid, ppid] of rows) if (ours.has(ppid) && !ours.has(pid)) (ours.add(pid), (grew = true));
    }
    const seconds = (t) => t.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
    return rows.filter(([pid]) => ours.has(pid)).reduce((sum, [, , time]) => sum + seconds(time), 0);
  };
  const before = cpu();
  await sleep(5000);
  report("Doing nothing: processor (%)", 1, ((cpu() - before) / 5) * 100, "all app processes, 5 s");

  page.close();
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await stopApp();
  if (!values.keep) rmSync(work, { recursive: true, force: true });
}

loads.push(loadNow());
const width = Math.max(...results.map((r) => r.action.length));
console.log(`\n${"Action".padEnd(width)}  Limit  Measured`);
for (const r of results) console.log(`${r.action.padEnd(width)}  ${String(r.limit).padStart(5)}  ${String(round(r.measured)).padStart(8)}  ${r.info ? "info" : r.ok ? "ok  " : "OVER"}  ${r.note}`);
const missing = ROWS - results.length;
if (missing > 0) console.log(`${missing} rows were not reached: see the error above.`);
console.log(`Times in ms. Load average now: ${loadavg().map((n) => n.toFixed(2)).join(" ")}`);
const busiest = Math.max(...loads);
if (busiest > BUSY_LOAD) console.log(`NOT RELIABLE: the load reached ${busiest.toFixed(1)}, over ${BUSY_LOAD} (half the cores). Run it again on a quiet Mac.`);
if (results.some((r) => !r.ok && !r.info)) process.exitCode = 1;

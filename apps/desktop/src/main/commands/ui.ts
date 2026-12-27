import type { BrowserWindow } from "electron";
import { stat, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import type { PageAim, PageFinish, PageSnapshot, PageState, UiActed, UiAim, UiRequest, UiSnapshot, UiWhich, UiWindowInfo, UiWindowRequest } from "../../shared/requests/ui";
import type { WindowAction } from "../../shared/menuCommands";
import { unsavedList } from "../edit/actions";
import { UserError } from "../errors";
import { foldersContaining } from "../match";
import { asActing, startActing, stopActing } from "../ui/acting";
import { Input } from "../ui/input";
import { menuItemOf, parseKey } from "../ui/keys";
import type { AppWindow } from "../windows";
import { windowState } from "./app";
import { coreHandlers } from "./core";
import type { CommandContext, Handlers } from "./handlers";

/** Two letters that differ from one start of the app to the next, so a ref from
 *  before a restart finds nothing. */
const LETTERS = 26;
const started = Math.floor(Date.now() / 1000);
const prefix = String.fromCharCode(97 + (Math.floor(started / LETTERS) % LETTERS), 97 + (started % LETTERS));
let next = 1;
/** Which window handed out which numbers. */
const given: { from: number; to: number; window: number }[] = [];

const REF = /^([a-z]{2})(\d+)$/;

function windowOfRef(ref: string, c: CommandContext): AppWindow {
  const match = REF.exec(ref);
  if (!match) throw new UserError("invalid", `"${ref}" is not a ref. A ref is the word in [ ] in a snapshot, like ${prefix}12: filemark ui snapshot`);
  const number = Number(match[2]);
  const range = match[1] === prefix ? given.find((g) => number >= g.from && number < g.to) : undefined;
  if (!range) throw new UserError("not_found", `No element has the ref ${ref}.${match[1] !== prefix ? " It is from before Filemark started again." : ""} Take a new snapshot: filemark ui snapshot`);
  const win = c.windows.all().find((w) => !w.browser.isDestroyed() && w.browser.id === range.window);
  if (!win) throw new UserError("not_found", `The window with ${ref} is closed. See: filemark ui windows`);
  return win;
}

function took(win: AppWindow, to: number): void {
  if (to <= next) return;
  const last = given.at(-1);
  if (last?.window === win.browser.id && last.to === next) last.to = to;
  else given.push({ from: next, to, window: win.browser.id });
  next = to;
}

const numbered = (): { prefix: string; next: number } => ({ prefix, next });

/** The windows, the one used last first. */
function byUse(c: CommandContext): AppWindow[] {
  const used = (w: AppWindow): number => (w.projectId ? (c.state.project(w.projectId)?.lastOpenedAt ?? 0) : 0);
  const front = c.windows.focused();
  return c.windows.all().filter((w) => !w.browser.isDestroyed()).sort((a, b) => Number(b === front) - Number(a === front) || used(b) - used(a));
}

function choose(r: UiWhich & { ref?: string }, c: CommandContext): AppWindow {
  const list = byUse(c);
  if (r.window !== undefined) {
    const win = list.find((w) => w.browser.id === r.window);
    if (!win) throw new UserError("not_open", `No window ${r.window}. Open windows: ${list.map((w) => `${w.browser.id} (${info(w, c).title})`).join(", ") || "none"}`);
    return same(win, r, c);
  }
  if (r.project !== undefined) return same(c.windowOf(c.find(r.project)), r, c);
  if (r.ref !== undefined) return windowOfRef(r.ref, c);
  // The project of the folder the command runs in, when its window is open.
  for (const { project } of foldersContaining(c.state.projects, r.cwd)) {
    const win = c.windows.forProject(project.id);
    if (win) return win;
  }
  const win = list[0];
  if (!win) throw new UserError("not_open", "Filemark has no window open. Open one: filemark project open NAME --background, or the list of projects: filemark window projects --background");
  return win;
}

/** A ref must be of the window that was named. */
function same(win: AppWindow, r: { ref?: string }, c: CommandContext): AppWindow {
  if (r.ref !== undefined && windowOfRef(r.ref, c) !== win) throw new UserError("invalid", `${r.ref} is in another window (${info(windowOfRef(r.ref, c), c).title}), not in ${info(win, c).title}.`);
  return win;
}

function info(win: AppWindow, c: CommandContext): UiWindowInfo {
  const project = win.projectId ? (c.state.project(win.projectId)?.name ?? null) : null;
  return { id: win.browser.id, project, title: win.browser.getTitle() };
}

async function ask<T>(win: AppWindow, request: UiWindowRequest): Promise<T> {
  const answer = await win.request(request);
  if (!answer.ok) throw new UserError(answer.error.code, answer.error.message);
  return answer.data as T;
}

/* ── One action at a time ──────────────────────────────────────────────── */

let queue: Promise<unknown> = Promise.resolve();

/** Two commands at once would mix their mouse and keys. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = queue.then(work);
  queue = mine.catch(() => undefined);
  return mine;
}

interface Doing {
  win: AppWindow;
  input: Input;
  aim(at: UiAim): Promise<PageAim>;
}

const LOADED_MS = 20_000;
const CHECK_MS = 50;

/** Runs one action and tells what it did: what was hit and what is different now. */
function act(r: UiWhich & { ref?: string; yes?: boolean }, c: CommandContext, work: (d: Doing) => Promise<{ hit: string | null; value?: string | null; scroll?: string }>): Promise<UiActed> {
  return inTurn(async () => {
    const win = choose(r, c);
    const { browser } = win;
    const input = await Input.of(browser.webContents);
    const wasOpen = new Map(c.windows.all().map((w) => [w.browser.id, info(w, c)]));
    const me = info(win, c);
    const acting = startActing(browser.webContents);
    try {
      await ask(win, { ask: "ui.begin", yes: r.yes ?? false, ...numbered() });
      let done: Awaited<ReturnType<typeof work>>;
      let end: PageFinish;
      try {
        done = await asActing(acting, () => work({ win, input, aim: (at) => ask<PageAim>(win, { ask: "ui.aim", ...at }) }));
      } catch (err) {
        // The page takes its own dialogs back also when nothing was done.
        if (alive(browser) && win.answering) await ask<PageFinish>(win, { ask: "ui.finish", ...numbered() }).then((f) => took(win, f.next)).catch(() => undefined);
        throw err;
      }
      try {
        end = await ask<PageFinish>(win, { ask: "ui.finish", ...numbered() });
        took(win, end.next);
      } catch (err) {
        end = await afterLoss(win, err);
      }
      const open = new Map(c.windows.all().filter((w) => alive(w.browser)).map((w) => [w.browser.id, info(w, c)]));
      if (end.missed) throw new UserError("invalid", `The click on ${done.hit} would have hit ${end.missed}, which came in front of it. It was stopped, nothing was done. Take a new snapshot: filemark ui snapshot`);
      return {
        window: alive(browser) ? info(win, c) : me,
        hit: done.hit,
        changes: end.changes,
        more: end.more,
        questions: end.questions,
        copied: [...acting.copied, ...end.copied],
        held: [...acting.held, ...end.held],
        errors: end.errors,
        opened: [...open].filter(([id]) => !wasOpen.has(id)).map(([, w]) => w),
        closed: [...wasOpen].filter(([id]) => !open.has(id)).map(([, w]) => w),
        ...(typeof done.value === "string" && { value: done.value }),
        ...(done.scroll && { scroll: done.scroll }),
      };
    } finally {
      stopActing(acting);
    }
  });
}

const alive = (browser: BrowserWindow): boolean => !browser.isDestroyed();

const NOTHING: PageFinish = { missed: null, changes: [], more: 0, questions: [], copied: [], held: [], errors: [], next: 0 };

/** The action closed the window or loaded its page again: that is what changed. */
async function afterLoss(win: AppWindow, err: unknown): Promise<PageFinish> {
  if (!alive(win.browser)) return NOTHING;
  const end = Date.now() + LOADED_MS;
  while (alive(win.browser) && !win.answering && Date.now() < end) await new Promise((r) => setTimeout(r, CHECK_MS));
  if (!alive(win.browser)) return NOTHING;
  const lost = err instanceof UserError && /loaded again/.test(err.message);
  if (!lost) throw err;
  return { ...NOTHING, changes: ["The window loaded again: every ref is new. Take a snapshot: filemark ui snapshot"] };
}

/* ── The commands ──────────────────────────────────────────────────────── */

const MODIFIER_BITS: Record<string, number> = { option: 1, ctrl: 2, cmd: 4, shift: 8 };
const POLL_MS = 200;

export const uiHandlers: Handlers<UiRequest> = {
  "ui.windows": (_r, c) => byUse(c).map((w) => ({ ...info(w, c), ...windowState(w), minimized: w.browser.isMinimized() })),

  "ui.state": (r, c) =>
    inTurn(async () => {
      const win = choose(r, c);
      const { next: to, ...page } = await ask<PageState>(win, { ask: "ui.state", ...numbered() });
      took(win, to);
      const project = win.projectId ? c.state.project(win.projectId) : undefined;
      return {
        ...page,
        window: { ...info(win, c), ...windowState(win), minimized: win.browser.isMinimized() },
        project: project?.name ?? null,
        sides: project ? await coreHandlers["side.show"]({ cmd: "side.show", project: project.id }, c) : null,
        unsaved: project ? unsavedList(c, project).map((u) => c.pathOf(project, u.file) ?? u.file.path) : [],
      };
    }),

  async "ui.snapshot"(r, c): Promise<UiSnapshot> {
    return inTurn(async () => {
      const win = choose(r, c);
      const { cmd: _cmd, window: _window, project: _project, cwd: _cwd, ...show } = r;
      const page = await ask<PageSnapshot>(win, { ask: "ui.snapshot", ...show, ...numbered() });
      took(win, page.next);
      return { window: info(win, c), lines: page.lines, total: page.total, underMouse: page.underMouse, skip: r.skip, behind: page.behind, regions: page.regions };
    });
  },

  "ui.click": (r, c) =>
    act(r, c, async ({ input, aim }) => {
      const at = await aim({ ref: r.ref, guard: true, ...(r.line !== undefined && { line: r.line }), ...(r.column !== undefined && { column: r.column }) });
      await input.click(at, r.button, r.count, r.keys.reduce((bits, k) => bits | MODIFIER_BITS[k]!, 0));
      return { hit: at.label };
    }),

  "ui.hover": (r, c) =>
    act(r, c, async ({ input, aim }) => {
      const at = await aim({ ref: r.ref, guard: false });
      await input.move(at);
      return { hit: at.label };
    }),

  "ui.type": (r, c) =>
    act(r, c, async ({ win, input }) => {
      const field = await ask<{ how: "keys" | "fill"; label: string }>(win, { ask: "ui.focus", ref: r.ref, then: r.where });
      if (field.how === "fill") await ask(win, { ask: "ui.fill", ref: r.ref, text: r.text, where: r.where });
      else if (r.text) await input.insert(r.text);
      else if (r.where === "replace") await input.press(parseKey("backspace"));
      const value = await ask<string | null>(win, { ask: "ui.typed", ref: r.ref });
      if (r.submit) await input.press(parseKey("enter"));
      return { hit: field.label, value };
    }),

  "ui.select": (r, c) => act(r, c, async ({ win }) => ({ hit: await ask<string>(win, { ask: "ui.select", ref: r.ref, value: r.value }) })),

  "ui.press"(r, c) {
    // All are checked before the first is pressed.
    const keys = r.keys.map((written) => {
      const key = parseKey(written);
      return { key, item: menuItemOf(key) };
    });
    return act(r, c, async ({ win, input }) => {
      const field = await ask<{ label: string } | null>(win, { ask: "ui.focus", then: "nothing", ...(r.ref !== undefined && { ref: r.ref }) });
      for (const { key, item } of keys) {
        await input.press(key);
        // As on the Mac: the page has the first say, then the menu bar.
        if (item && !(await ask<boolean>(win, { ask: "ui.key-used" }))) runMenuItem(win, item.id, c);
      }
      return { hit: `${keys.map((k) => k.key.name).join(", ")}${field ? ` in ${field.label}` : ""}` };
    });
  },

  "ui.scroll": (r, c) =>
    act(r, c, async ({ win }) => {
      const done = await ask<{ label: string; where: string }>(win, { ask: "ui.scroll", to: r.to, pages: r.pages, ...(r.ref !== undefined && { ref: r.ref }) });
      return { hit: done.label, scroll: done.where };
    }),

  "ui.drag": (r, c) =>
    act(r, c, async ({ win, input, aim }) => {
      if (windowOfRef(r.onto, c) !== win) throw new UserError("invalid", `${r.onto} is in another window. A drag stays in one window.`);
      const from = await aim({ ref: r.ref, guard: false, place: "on" });
      // Both must be in sight at the same time; checked before the mouse goes down.
      let to = await aim({ ref: r.onto, guard: false, place: r.place });
      const again = await aim({ ref: r.ref, guard: false, place: "on" });
      if (Math.abs(again.x - from.x) > 1 || Math.abs(again.y - from.y) > 1) to = await aim({ ref: r.onto, guard: false, place: r.place });
      const dragged = await input.drag(again, async () => to);
      return { hit: `${from.label} onto ${to.label}${dragged ? "" : " (moved with the mouse held; the app started no drag of its own)"}` };
    }),

  async "ui.wait"(r, c) {
    const win = choose(r, c);
    const what = r.ref ?? `"${r.text}"`;
    const from = Date.now();
    for (;;) {
      const there = await ask<boolean>(win, { ask: "ui.look", ...(r.ref !== undefined && { ref: r.ref }), ...(r.text !== undefined && { text: r.text }) });
      if (there !== r.gone) return { window: info(win, c), found: there, waited: Date.now() - from };
      if (Date.now() - from >= r.seconds * 1000) throw new UserError("not_found", `${what} is ${r.gone ? "still there" : "not there"} after ${r.seconds} seconds. See what is: filemark ui snapshot`);
      await new Promise((done) => setTimeout(done, POLL_MS));
    }
  },

  async "ui.screenshot"(r, c) {
    if (extname(r.path).toLowerCase() !== ".png") throw new UserError("invalid", `${r.path}: a picture of the window is a PNG, so the name must end in .png`);
    const there = await stat(r.path).catch(() => null);
    if (there && !r.force) throw new UserError("invalid", `${r.path} is there already. Add --force to replace it.`);
    if (there?.isDirectory()) throw new UserError("invalid", `${r.path} is a folder.`);
    if (!(await stat(dirname(r.path)).catch(() => null))?.isDirectory()) throw new UserError("not_found", `No folder ${dirname(r.path)}`);
    return inTurn(async () => {
      const win = choose(r, c);
      const input = await Input.of(win.browser.webContents);
      const box = r.ref ? await ask<{ x: number; y: number; width: number; height: number }>(win, { ask: "ui.box", ref: r.ref }) : undefined;
      if (box && (box.width < 1 || box.height < 1)) throw new UserError("invalid", `${r.ref} has no size in the window now.`);
      const zoom = win.browser.webContents.getZoomFactor();
      const picture = await input.picture(box && { x: box.x * zoom, y: box.y * zoom, width: box.width * zoom, height: box.height * zoom });
      await writeFile(r.path, picture);
      // A PNG says its size in the bytes after its first header.
      return { window: info(win, c), path: r.path, width: picture.readUInt32BE(16), height: picture.readUInt32BE(20) };
    });
  },
};

const HERE: readonly string[] = ["reload", "zoom-in", "zoom-out", "zoom-reset"] satisfies WindowAction[];

/** What the menu bar does with a key, in this window instead of the one in front. */
function runMenuItem(win: AppWindow, id: string, c: CommandContext): void {
  if (HERE.includes(id)) win.act(id as WindowAction);
  else if (id === "close-window") setImmediate(() => win.act("close"));
  else if (id === "all-projects") c.windows.openStart({ raise: true });
  else win.send({ type: "run-command", id });
}

import assert from "node:assert/strict";
import { test } from "node:test";
import { uiHandlers } from "../src/main/commands/ui";
import type { CommandContext } from "../src/main/commands/handlers";
import { fromPage, heldBack } from "../src/main/ui/acting";
import { imagesReady } from "../src/main/images";
import { openOutside } from "../src/main/screen";
import type { UiActed, UiSnapshot, UiWindowRequest } from "../src/shared/requests/ui";

/** A window whose page answers from a table, and which notes the mouse and keys it gets. */
function fakeWindow(id: number, projectId: string | null, answers: Partial<Record<UiWindowRequest["ask"], (r: never) => unknown>> = {}) {
  const sent: { method: string; params: Record<string, unknown> }[] = [];
  const asked: string[] = [];
  let attached = false;
  const webContents = {
    debugger: { isAttached: () => attached, attach: () => void (attached = true), detach: () => void (attached = false), on: () => undefined, sendCommand: async (method: string, params: Record<string, unknown>) => (sent.push({ method, params }), {}) },
    once: () => undefined,
    setBackgroundThrottling: () => undefined,
    isDestroyed: () => false,
  };
  let made = 0;
  const own: Record<string, (r: never) => unknown> = {
    "ui.snapshot": (r: { prefix: string; next: number }) => ({ lines: [`button [${r.prefix}${r.next}]`], total: 1, behind: [], regions: {}, next: r.next + 1 + made++ }),
    "ui.begin": () => null,
    "ui.finish": (r: { next: number }) => ({ missed: null, changes: [], more: 0, questions: [], copied: [], held: [], errors: [], next: r.next }),
    "ui.aim": () => ({ x: 10, y: 20, label: "button" }),
    ...(answers as Record<string, (r: never) => unknown>),
  };
  const win = {
    projectId,
    answering: true,
    browser: { id, webContents, isDestroyed: () => false, getTitle: () => `w${id}` },
    async request(r: { ask: string }) {
      asked.push(r.ask);
      try {
        return { ok: true, data: await own[r.ask]!(r as never) };
      } catch (err) {
        return { ok: false, error: { code: "invalid", message: (err as Error).message } };
      }
    },
  };
  return { win, sent, asked };
}

function context(list: ReturnType<typeof fakeWindow>[]): CommandContext {
  const projects = [
    { id: "a", name: "A", folders: [{ id: "fa", path: "/a" }], lastOpenedAt: 1 },
    { id: "b", name: "B", folders: [{ id: "fb", path: "/b" }], lastOpenedAt: 9 },
  ];
  const windows = { all: () => list.map((l) => l.win), focused: () => null, forProject: (id: string) => list.find((l) => l.win.projectId === id)?.win };
  return {
    windows,
    state: { projects, project: (id: string) => projects.find((p) => p.id === id) },
    find: (key: string) => projects.find((p) => p.name === key || p.id === key),
    windowOf: (p: { id: string }) => windows.forProject(p.id),
  } as unknown as CommandContext;
}

const show = { cmd: "ui.snapshot", visible: false, skip: 0, limit: 10 } as const;
const refIn = (s: UiSnapshot): string => /\[(.*)\]/.exec(s.lines[0]!)![1]!;
const click = (ref: string, more = {}) => ({ cmd: "ui.click", ref, count: 1, button: "left", keys: [] as string[], yes: false, cwd: "/", ...more }) as const;

test("the window: by id, by project, by the folder you are in, else the one used last", async () => {
  const [a, b, start] = [fakeWindow(1, "a"), fakeWindow(2, "b"), fakeWindow(3, null)];
  const c = context([a, b, start]);
  const windowOf = async (r: object): Promise<number> => ((await uiHandlers["ui.snapshot"]({ ...show, cwd: "/", ...r }, c)) as UiSnapshot).window.id;
  assert.equal(await windowOf({ window: 3 }), 3);
  assert.equal(await windowOf({ project: "A" }), 1);
  assert.equal(await windowOf({ cwd: "/a/deep" }), 1);
  assert.equal(await windowOf({}), 2);
  await assert.rejects(windowOf({ window: 7 }), /No window 7\. Open windows: /);
  await assert.rejects(async () => uiHandlers["ui.snapshot"]({ ...show, cwd: "/" }, context([])), /filemark project open NAME --background/);
});

test("a ref finds its own window, is never given twice, and an old one hits nothing", async () => {
  const [a, b] = [fakeWindow(1, "a"), fakeWindow(2, "b")];
  const c = context([a, b]);
  const inA = refIn((await uiHandlers["ui.snapshot"]({ ...show, cwd: "/", project: "A" }, c)) as UiSnapshot);
  const inB = refIn((await uiHandlers["ui.snapshot"]({ ...show, cwd: "/", project: "B" }, c)) as UiSnapshot);
  assert.notEqual(inA, inB);
  // The other window was used last and the folder is the other project's: the ref still wins.
  const done = (await uiHandlers["ui.click"](click(inA, { cwd: "/b" }), c)) as UiActed;
  assert.equal(done.window.id, 1);
  assert.deepEqual(b.sent, []);
  const old = `${inA.startsWith("aa") ? "bb" : "aa"}1`;
  await assert.rejects(async () => uiHandlers["ui.click"](click(old), c), /before Filemark started again/);
  await assert.rejects(async () => uiHandlers["ui.click"](click(`${inA.slice(0, 2)}99999`), c), /No element has the ref/);
  await assert.rejects(async () => uiHandlers["ui.click"](click("button"), c), /is not a ref/);
  // A script whose search found nothing sends an empty ref.
  await assert.rejects(async () => uiHandlers["ui.click"](click(""), c), /is not a ref/);
  await assert.rejects(async () => uiHandlers["ui.click"](click("", { project: "A" }), c), /is not a ref/);
  await assert.rejects(async () => uiHandlers["ui.click"](click(inA, { project: "B" }), c), /is in another window/);
  assert.deepEqual(b.sent, []);
});

test("a click is real mouse input at the place the page gave; one that the page refuses sends none", async () => {
  const a = fakeWindow(1, "a");
  const c = context([a]);
  const ref = refIn((await uiHandlers["ui.snapshot"]({ ...show, cwd: "/" }, c)) as UiSnapshot);
  await uiHandlers["ui.click"](click(ref, { button: "right", keys: ["cmd"] }), c);
  const mouse = a.sent.filter((s) => s.method === "Input.dispatchMouseEvent").map((s) => s.params);
  assert.deepEqual(mouse.map((m) => m.type), ["mouseMoved", "mousePressed", "mouseReleased"]);
  assert.partialDeepStrictEqual(mouse[1], { x: 10, y: 20, button: "right", modifiers: 4 });

  const off = fakeWindow(1, "a", {
    "ui.aim": () => {
      throw new Error("button can't be used now: nothing to save. Nothing was done.");
    },
  });
  await assert.rejects(async () => uiHandlers["ui.click"](click(ref), context([off])), /nothing to save/);
  assert.ok(!off.sent.some((s) => s.method.startsWith("Input.dispatch")));
  assert.equal(off.asked.at(-1), "ui.finish", "the page gets its own dialogs back");

  const missed = fakeWindow(1, "a", { "ui.finish": (r: { next: number }) => ({ missed: "the shade", changes: [], more: 0, questions: [], copied: [], held: [], errors: [], next: r.next }) });
  await assert.rejects(async () => uiHandlers["ui.click"](click(ref), context([missed])), /would have hit the shade.*nothing was done/);
});

test("actions take turns", async () => {
  const order: string[] = [];
  const a = fakeWindow(1, "a", {
    "ui.begin": () => void order.push("begin"),
    "ui.aim": async () => {
      await new Promise((r) => setTimeout(r, 20));
      return { x: 1, y: 1, label: "b" };
    },
    "ui.finish": (r: { next: number }) => (order.push("end"), { missed: null, changes: [], more: 0, questions: [], copied: [], held: [], errors: [], next: r.next }),
  });
  const c = context([a]);
  const ref = refIn((await uiHandlers["ui.snapshot"]({ ...show, cwd: "/" }, c)) as UiSnapshot);
  await Promise.all([1, 2, 3].map(() => uiHandlers["ui.click"](click(ref), c)));
  assert.deepEqual(order, ["begin", "end", "begin", "end", "begin", "end"]);
});

test("what an action sets off opens no other app; a person's click still does", async () => {
  const a = fakeWindow(1, "a");
  a.win.request = (
    (first) =>
    async (r: { ask: string }) => {
      if (r.ask === "ui.finish") await fromPage(a.win.browser.webContents as never, () => (assert.equal(imagesReady("save"), false), openOutside("https://example.com/")));
      return first.call(a.win, r);
    }
  )(a.win.request);
  const c = context([a]);
  const ref = refIn((await uiHandlers["ui.snapshot"]({ ...show, cwd: "/" }, c)) as UiSnapshot);
  const done = (await uiHandlers["ui.click"](click(ref), c)) as UiActed;
  assert.match(done.held.shift()!, /filemark export images/);
  assert.equal(imagesReady("save"), true, "a person's click");
  assert.deepEqual(done.held, ["Not opened, since it would bring another app forward: https://example.com/"]);
  assert.equal(fromPage(a.win.browser.webContents as never, () => heldBack("x")), false, "the action is over");
});

test("waiting ends when it is there, and fails in time when it is not", async () => {
  let looks = 0;
  const a = fakeWindow(1, "a", { "ui.look": () => ++looks > 2 });
  const wait = { cmd: "ui.wait", text: "Done", gone: false, seconds: 5, cwd: "/" } as const;
  assert.partialDeepStrictEqual(await uiHandlers["ui.wait"](wait, context([a])), { found: true });
  await assert.rejects(async () => uiHandlers["ui.wait"]({ ...wait, gone: true, seconds: 1 }, context([fakeWindow(1, "a", { "ui.look": () => true })])), /still there after 1 seconds/);
});

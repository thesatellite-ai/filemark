import type { PageAim, PageFinish, PageState, ScrollTo, UiAim, UiRegion, UiWindowRequest } from "../../../shared/requests/ui";
import { stillReading } from "@filemark/core";
import { didYouMean } from "../../../shared/nearest";
import { watchAttempts, type AttemptWatch } from "../bridge";
import { RequestError } from "../requests/handlers";
import { useWindow } from "../windowState";
import { cut, disabledWhy, isControl, nameOf, quote, roleOf, squash } from "./names";
import { find, lastSeen, lookUp, nextNumber, numberFrom, refOf, sawAs } from "./refs";
import { changesBetween, controlLine, inSight, isHidden, modal, nameFromParts, read, scrolls, scrollText, type Line } from "./snapshot";
import { editorOfElement } from "./textEditor";

type Ask<K extends UiWindowRequest["ask"]> = Extract<UiWindowRequest, { ask: K }>;

const modalNote = (dialog: Element): string => `the dialog ${quote(nameFromParts(dialog))} lies over it. Answer or close that first (filemark ui snapshot --region front)`;

/** Refuses what an open dialog lies over. */
function uncovered(el: Element, label: string): void {
  const front = modal();
  if (front && !holds(front, el)) throw new RequestError("invalid", `${label} can't be reached: ${modalNote(front)}. Nothing was done.`);
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The page counts as quiet after this long without a change. */
const QUIET_MS = 180;
const SETTLE_MAX_MS = 4000;
const MAX_CHANGES = 40;
const MAX_COPIED = 2000;

/* ── What happens during one action ────────────────────────────────────── */

interface Act {
  before: Line[];
  lastChange: number;
  questions: PageFinish["questions"];
  copied: string[];
  held: string[];
  watch: AttemptWatch;
  /** The element the click must reach. */
  guard: { el: Element; decided: boolean; missed: string | null } | null;
  key: KeyboardEvent | null;
  stop(): void;
}

let act: Act | null = null;

/** Mouse events that reach another element than the one aimed at go nowhere. */
const MOUSE = ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "dblclick", "auxclick", "contextmenu"] as const;

export function begin({ prefix, next, yes }: Ask<"ui.begin">): null {
  act?.stop();
  numberFrom({ prefix, next });
  const undo: (() => void)[] = [];
  const swap = <T extends object, K extends keyof T>(on: T, key: K, value: T[K]): void => {
    const own = Object.getOwnPropertyDescriptor(on, key);
    Object.defineProperty(on, key, { value, configurable: true, writable: true });
    undo.push(() => (own ? Object.defineProperty(on, key, own) : delete on[key]));
  };
  const listen = (target: EventTarget, type: string, on: (e: never) => void, capture: boolean): void => {
    target.addEventListener(type, on as EventListener, capture);
    undo.push(() => target.removeEventListener(type, on as EventListener, capture));
  };
  const now: Act = { before: read(), lastChange: performance.now(), questions: [], copied: [], held: [], watch: { pending: new Set(), errors: [] }, guard: null, key: null, stop: () => undo.splice(0).reverse().forEach((f) => f()) };
  act = now;

  const seen = new MutationObserver(() => (now.lastChange = performance.now()));
  seen.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  undo.push(() => seen.disconnect());
  watchAttempts(now.watch);
  undo.push(() => watchAttempts(null));

  // The page's Mac dialogs would wait on the screen for a person. The question
  // goes into the answer instead, and gets OK only when the command said --yes.
  swap(window, "confirm", (text) => {
    now.questions.push({ text: String(text ?? ""), answer: yes ? "OK" : "Cancel" });
    return yes;
  });
  swap(window, "alert", (text) => void now.questions.push({ text: String(text ?? ""), answer: "OK" }));
  swap(window, "prompt", (text) => {
    now.questions.push({ text: String(text ?? ""), answer: "Cancel" });
    return null;
  });
  swap(window, "print", () => void now.held.push("Printing opens a Mac dialog, so it was not done."));
  // The clipboard belongs to the person at the Mac: a copy comes back in the answer.
  const copy = async (text: string): Promise<void> => void now.copied.push(cut(String(text), MAX_COPIED));
  swap(navigator as { clipboard: Clipboard }, "clipboard", { writeText: copy, write: () => copy("(not text)"), readText: async () => "", read: async () => [] } as unknown as Clipboard);
  swap(Element.prototype, "requestFullscreen", async () => {
    now.held.push("Full screen takes over the Mac's screen, so it was not done.");
    throw new DOMException("Not from the command line", "NotAllowedError");
  });

  for (const type of MOUSE) {
    listen(
      window,
      type,
      (e: MouseEvent) => {
        const guard = now.guard;
        if (!guard) return;
        if (!guard.decided) {
          guard.decided = true;
          const path = e.composedPath();
          if (!path.includes(guard.el)) guard.missed = describe(path[0] instanceof Element ? path[0] : document.body);
        }
        if (guard.missed === null) return;
        e.preventDefault();
        e.stopImmediatePropagation();
      },
      true,
    );
  }
  listen(window, "keydown", (e: KeyboardEvent) => (now.key = e), true);
  return null;
}

/** Waits until nothing changes any more and the work the page started is done. */
async function quiet(now: Act): Promise<void> {
  const end = performance.now() + SETTLE_MAX_MS;
  let open = now.watch.pending.size;
  const waitFor = (work: Promise<unknown>): void => void work.finally(() => open--);
  const known = new Set<Promise<unknown>>();
  now.lastChange = performance.now();
  while (performance.now() < end) {
    for (const work of now.watch.pending) {
      if (known.has(work)) continue;
      known.add(work);
      waitFor(work);
    }
    open = Math.max(open, 0);
    if (performance.now() - now.lastChange >= QUIET_MS && open === 0) return;
    await sleep(25);
  }
}

export async function finish({ prefix, next }: Ask<"ui.finish">): Promise<PageFinish> {
  const now = act;
  if (!now) throw new RequestError("internal", "The window loaded again during the action. Look at it: filemark ui snapshot");
  await quiet(now);
  act = null;
  now.stop();
  numberFrom({ prefix, next: Math.max(next, nextNumber()) });
  const all = changesBetween(now.before, read());
  const shown = all.slice(0, MAX_CHANGES);
  for (const { line } of shown) if (line.ref && line.label) sawAs(line.ref, line.label);
  return { missed: now.guard?.missed ?? null, changes: shown.map((c) => c.text), more: all.length - shown.length, questions: now.questions, copied: now.copied, held: now.held, errors: now.watch.errors, next: nextNumber() };
}

/* ── Finding the place ─────────────────────────────────────────────────── */

const shortName = (el: Element): string => `${roleOf(el)} ${quote(nameOf(el))} [${refOf(el)}]`;

const describe = (el: Element): string => {
  const control = [el, ...ancestors(el)].find((e) => isControl(e));
  const over = el.closest("[role=dialog], [data-slot=dialog-content], [data-slot=popover-content], [role=menu]");
  if (control) return shortName(control);
  if (over) return `${roleOf(over)} ${quote(nameOf(over))}`;
  if (el.matches("[data-slot=dialog-overlay], [data-base-ui-backdrop], [data-base-ui-inert]")) return "the shade behind an open dialog or menu";
  return quote(cut(squash(el.textContent ?? ""), 60)) || el.tagName.toLowerCase();
};

function ancestors(el: Element): Element[] {
  const out: Element[] = [];
  for (let up = parentOf(el); up; up = parentOf(up)) out.push(up);
  return out;
}

/** The parent as drawn: out of a shadow root too. */
const parentOf = (el: Element): Element | null => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? (el.getRootNode() as ShadowRoot).host : null);

const holds = (outer: Element, inner: Element): boolean => outer === inner || ancestors(inner).includes(outer);

/** The element on top at this point, inside shadow roots too. */
function topAt(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

/** Still what the reader saw under this name. */
function same(ref: string, el: Element): void {
  const was = lastSeen(ref);
  if (!was || was === "text editor" || was.startsWith("scroll area")) return;
  const now = `${roleOf(el)} ${quote(nameOf(el))}`;
  if (was === now) return;
  sawAs(ref, now);
  throw new RequestError("invalid", `${ref} was ${was} and is now ${now}. Nothing was done. If that is the one you mean, run the command again.`);
}

function usable(ref: string): Element {
  const el = find(ref);
  same(ref, el);
  const why = disabledWhy(el);
  if (why !== null) throw new RequestError("invalid", `${describe(el)} can't be used now${why ? `: ${why}` : ""}. Nothing was done.`);
  return el;
}

const GRID = [0.5, 0.25, 0.75, 0.1, 0.9];

/** A point of the element that a click there really reaches. */
function pointOf(el: Element, place: UiAim["place"]): { x: number; y: number } | { over: Element | null } {
  let over: Element | null = null;
  const across = place === "before" ? [0.2] : place === "after" ? [0.8] : GRID;
  for (const r of el.getClientRects()) {
    if (r.width < 1 || r.height < 1) continue;
    for (const fy of GRID) {
      for (const fx of across) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        const top = topAt(x, y);
        if (top && holds(el, top)) {
          // Not on a button inside it, such as the cross of a tab.
          const inner = [top, ...ancestors(top)].find((e) => isControl(e));
          if (!inner || inner === el || !holds(el, inner)) return { x, y };
        } else over ??= top;
      }
    }
  }
  return { over };
}

/** Waits until it stops moving (a dialog that grows in, a list that scrolls). */
async function still(el: Element): Promise<void> {
  let last = "";
  for (let i = 0; i < 40; i++) {
    const r = el.getBoundingClientRect();
    const now = `${r.x},${r.y},${r.width},${r.height}`;
    if (now === last) return;
    last = now;
    await sleep(30);
  }
}

export async function aim({ ref, line, column, place, guard }: UiAim): Promise<PageAim> {
  let el = usable(ref);
  if (el instanceof HTMLSelectElement && guard && place === undefined) throw new RequestError("invalid", `${describe(el)} opens a Mac list, which can't be used from here. Pick with: filemark ui select ${ref} VALUE`);
  if (el.matches("input[type=file], input[type=color]") && guard) throw new RequestError("not_supported", `${describe(el)} opens a Mac window, which can't be used from here.`);
  if (el.tagName === "IFRAME") throw new RequestError("not_supported", `${describe(el)}.`);
  const label = describe(el);
  if (line !== undefined) return editorPoint(ref, el, line, column, guard);
  // A drawn-over check box is clicked through its label.
  const box = el.getBoundingClientRect();
  if (el instanceof HTMLInputElement && (box.width < 3 || box.height < 3) && el.labels?.length) el = el.labels[0]!;
  if (isHidden(el) || !el.getClientRects().length) throw new RequestError("invalid", `${label} is not shown now. Nothing was done. Take a new snapshot: filemark ui snapshot`);
  let at = pointOf(el, place);
  if (!("x" in at) || !inSight(el)) {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    await sleep(30);
  }
  await still(el);
  if (!el.isConnected) find(ref);
  at = pointOf(el, place);
  if (!("x" in at)) {
    const front = modal();
    const what = front && !holds(front, el) ? modalNote(front) : at.over ? `it lies under ${describe(at.over)}` : "it has no place in the window";
    throw new RequestError("invalid", `${label} can't be reached: ${what}. Nothing was done.`);
  }
  if (act && guard) act.guard = { el, decided: false, missed: null };
  return { ...at, label };
}

function editorPoint(ref: string, el: Element, line: number, column: number | undefined, guard: boolean): PageAim {
  const editor = editorOfElement(el);
  const model = editor?.getModel();
  if (!editor || !model) throw new RequestError("invalid", `--line is for a text editor, and ${ref} is ${describe(el)}.`);
  uncovered(el, `text editor [${ref}]`);
  if (line > model.getLineCount()) throw new RequestError("not_found", `The editor has ${model.getLineCount()} lines, so there is no line ${line}.`);
  const position = { lineNumber: line, column: Math.min(column ?? Infinity, model.getLineMaxColumn(line)) };
  editor.revealPositionInCenterIfOutsideViewport(position, 1);
  editor.render(true);
  const at = editor.getScrolledVisiblePosition(position);
  const box = editor.getDomNode()?.getBoundingClientRect();
  if (!at || !box) throw new RequestError("internal", "The editor could not show that line.");
  if (act && guard) act.guard = { el: editor.getDomNode()!, decided: false, missed: null };
  return { x: box.left + at.left, y: box.top + at.top + at.height / 2, label: `text editor [${ref}], line ${position.lineNumber}, column ${position.column}` };
}

/* ── Typing ────────────────────────────────────────────────────────────── */

const SET_WHOLE = ["date", "time", "datetime-local", "month", "week", "range"];

const isTextField = (el: Element): el is HTMLInputElement | HTMLTextAreaElement =>
  el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "reset", "file", "color", "image"].includes(el.type));

/** Gives an element the keyboard, with its text picked or the cursor at the end. */
export function focus({ ref, then }: Ask<"ui.focus">): { how: "keys" | "fill"; label: string } | null {
  if (!ref) return null;
  const el = usable(ref);
  const label = describe(el);
  const editor = editorOfElement(el);
  uncovered(el, label);
  if (editor) {
    editor.focus();
    return { how: "fill", label: `text editor [${ref}]` };
  }
  if (then !== "nothing") {
    if (!isTextField(el) && !(el instanceof HTMLElement && el.isContentEditable)) throw new RequestError("invalid", `${label} takes no text. Nothing was done.${el instanceof HTMLSelectElement ? ` Pick with: filemark ui select ${ref} VALUE` : ""}`);
    if (isTextField(el) && el.readOnly) throw new RequestError("invalid", `${label} is read only. Nothing was done.`);
  }
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  (el as HTMLElement).focus({ preventScroll: true });
  if (document.activeElement !== el && (el.getRootNode() as Document | ShadowRoot).activeElement !== el) throw new RequestError("invalid", `${label} does not take the keyboard. Click it instead: filemark ui click ${ref}`);
  if (then === "nothing") return { how: "keys", label };
  if (el instanceof HTMLInputElement && SET_WHOLE.includes(el.type)) return { how: "fill", label };
  if (isTextField(el)) {
    if (then === "replace") el.select();
    else if (then === "end" && el.selectionStart !== null) el.setSelectionRange(el.value.length, el.value.length);
  } else if (then !== "cursor") {
    getSelection()?.selectAllChildren(el);
    if (then === "end") getSelection()?.collapseToEnd();
  }
  return { how: "keys", label };
}

/** Text that does not go in key by key: into an editor, whole, as a paste does
 *  (no brackets closed, nothing indented), or a date into its field. */
export function fill({ ref, text, where }: Ask<"ui.fill">): null {
  const el = find(ref);
  const editor = editorOfElement(el);
  if (!editor) {
    setValue(el as HTMLInputElement, text);
    if ((el as HTMLInputElement).value !== text) throw new RequestError("invalid", `The field did not take ${quote(text)}; it holds ${quote((el as HTMLInputElement).value)}. A date is written 2026-01-31.`);
    return null;
  }
  const model = editor.getModel();
  if (!model) throw new RequestError("invalid", "The editor is still loading. Try again.");
  if (editor.getRawOptions().readOnly) throw new RequestError("invalid", "This file is open for reading only. Nothing was done.");
  const all = model.getFullModelRange();
  if (where === "replace") editor.setSelection(all);
  else if (where === "end") editor.setPosition({ lineNumber: all.endLineNumber, column: all.endColumn });
  editor.pushUndoStop();
  if (text === "") editor.trigger("ui", "deleteLeft", null);
  else editor.trigger("ui", "paste", { text, pasteOnNewLine: false, multicursorText: null });
  editor.pushUndoStop();
  return null;
}

/** As React listens for it: through the element's own setter, then the events. */
function setValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

/** What the field holds after typing; null when it is gone (a name that was taken). */
export function typed({ ref }: Ask<"ui.typed">): string | null {
  const el = lookUp(ref);
  if (!el) return null;
  const model = editorOfElement(el)?.getModel();
  if (model) return model.getValue().length > MAX_COPIED ? null : model.getValue();
  return isTextField(el) ? cut(el.value, MAX_COPIED) : cut(el.textContent ?? "", MAX_COPIED);
}

export function select({ ref, value }: Ask<"ui.select">): string {
  const el = usable(ref);
  if (!(el instanceof HTMLSelectElement)) throw new RequestError("invalid", `${describe(el)} is not a select. A list that opens in the window: click it, then click the choice.`);
  uncovered(el, describe(el));
  const wanted = value.trim().toLowerCase();
  const options = [...el.options];
  const names = options.map((o) => squash(o.text));
  const hit = options.find((o) => o.value === value) ?? options[names.findIndex((n) => n.toLowerCase() === wanted)];
  if (!hit) throw new RequestError("not_found", `${describe(el)} has no choice "${value}".${didYouMean(value, names)} Choices: ${names.join(", ")}`);
  if (hit.disabled) throw new RequestError("invalid", `The choice "${squash(hit.text)}" can't be picked now.`);
  el.focus({ preventScroll: true });
  setValue(el, hit.value);
  return describe(el);
}

export const keyUsed = (): boolean => {
  const key = act?.key;
  if (act) act.key = null;
  // A key the page took no notice of goes on to the Mac's menu.
  return key?.defaultPrevented ?? false;
};

/* ── Looking ───────────────────────────────────────────────────────────── */

const PAGE_SHARE = 0.85;

export async function scroll({ to, ref, pages }: Ask<"ui.scroll">): Promise<{ label: string; where: string }> {
  const el = ref ? find(ref) : null;
  if (to === "here") {
    if (!el) throw new RequestError("invalid", "Say what to bring in sight: filemark ui scroll here REF");
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    return { label: describe(el), where: inSight(el) ? "in sight" : "not in sight: something closed or a part with no size holds it" };
  }
  const editor = el && editorOfElement(el);
  if (editor) {
    const size = editor.getLayoutInfo();
    const step = { up: [0, -size.height], down: [0, size.height], left: [-size.contentWidth, 0], right: [size.contentWidth, 0], top: [0, -Infinity], bottom: [0, Infinity] }[to];
    const top = Math.max(0, Math.min(editor.getScrollHeight() - size.height, editor.getScrollTop() + step[1]! * PAGE_SHARE * pages));
    editor.setScrollPosition({ scrollTop: top, scrollLeft: Math.max(0, editor.getScrollLeft() + step[0]! * PAGE_SHARE * pages) }, 1);
    return { label: `text editor [${ref}]`, where: `line ${editor.getVisibleRanges()[0]?.startLineNumber ?? 1} at the top` };
  }
  const box = el ? [el, ...ancestors(el), ...el.querySelectorAll("*")].find((e) => scrolls(e)) : ([...document.querySelectorAll("[data-fv-viewer-scroll], [data-page]")].flatMap((e) => [e, ...e.querySelectorAll("*")]).find((e) => scrolls(e)) ?? [...document.querySelectorAll("*")].find((e) => scrolls(e)));
  if (!box) throw new RequestError("invalid", el ? `${describe(el)} is in no part that scrolls.` : "Nothing in this window scrolls now.");
  await scrollBox(box, to, pages);
  const line = [...read(box)][0];
  return { label: line?.label ? line.text : "the shown page", where: scrollText(box) };
}

async function scrollBox(box: Element, to: Exclude<ScrollTo, "here">, pages: number): Promise<void> {
  const down = box.clientHeight * PAGE_SHARE * pages;
  const across = box.clientWidth * PAGE_SHARE * pages;
  if (to === "top" || to === "bottom") box.scrollTo({ top: to === "top" ? 0 : box.scrollHeight, behavior: "instant" });
  else box.scrollBy({ top: to === "down" ? down : to === "up" ? -down : 0, left: to === "right" ? across : to === "left" ? -across : 0, behavior: "instant" });
  await sleep(50);
}

/** For `ui wait`: is it there now, in sight or not? */
export function look({ text, ref }: Ask<"ui.look">): boolean {
  if (ref) {
    const el = lookUp(ref);
    return !!el && !isHidden(el) && el.getClientRects().length > 0;
  }
  const wanted = squash(text ?? "").toLowerCase();
  return read().some((l) => l.text.toLowerCase().includes(wanted));
}

export function box({ ref }: Ask<"ui.box">): { x: number; y: number; width: number; height: number } {
  const el = find(ref);
  el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  const r = el.getBoundingClientRect();
  const x = Math.max(0, r.left);
  const y = Math.max(0, r.top);
  return { x, y, width: Math.min(innerWidth, r.right) - x, height: Math.min(innerHeight, r.bottom) - y };
}

export function state(from: Ask<"ui.state">): PageState {
  numberFrom(from);
  const lines = read();
  const at = document.activeElement;
  const focused = at && at !== document.body ? (editorOfElement(at) ? "text editor" : isControl(at) ? controlLine(at).text : null) : null;
  return {
    title: useWindow.getState().project?.name ?? "Filemark",
    dialogs: lines.filter((l) => l.region === "front" && /^(dialog|alertdialog|menu)( |$)/.test(l.text)).map((l) => l.text),
    messages: useWindow.getState().notices.map((n) => n.text),
    focus: focused,
    theme: document.documentElement.dataset.theme ?? "light",
    size: { width: innerWidth, height: innerHeight },
    regions: [...new Set(lines.map((l): UiRegion => l.region))],
    loading: stillReading(document),
    next: nextNumber(),
  };
}

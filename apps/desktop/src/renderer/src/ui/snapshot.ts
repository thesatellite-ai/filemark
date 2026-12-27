import { UI_REGIONS, type PageSnapshot, type UiRegion, type UiShow } from "../../../shared/requests/ui";
import { cut, disabledWhy, EDITOR, EDITOR_WIDGETS, isControl, nameOf, quote, roleOf, squash, statesOf, textIn } from "./names";
import { find, nextNumber, refOf, sawAs } from "./refs";
import { editorAt } from "./textEditor";

/** One line of the page as text. */
export interface Line {
  /** Without its indent and mark. */
  text: string;
  region: UiRegion;
  depth: number;
  /** From the shown file, so not the app's own words. */
  content: boolean;
  ref?: string;
  /** Role and name, which stay the same while its state changes. */
  label?: string;
  /** What to compare instead of the text: an editor's line without its number,
   *  which changes with every line put in above; or which dialog it is. */
  same?: string;
  /** A control that is drawn only while the mouse is over its row. */
  underMouse?: true;
}

const REGION_ORDER = Object.keys(UI_REGIONS) as UiRegion[];
const MAX_TEXT = 400;
const MAX_DEPTH = 12;
/** More text than this that is gone is only counted. */
const FEW_GONE = 5;
/** Lines of an open editor in a snapshot of the whole window. */
const EDITOR_LINES = 60;

const FRONT = "[role=dialog], [role=alertdialog], [role=menu], [role=tooltip], [data-slot=popover-content], [data-slot=dialog-content], [data-slot=sheet-content]";
const PANELS = "aside, [role=tablist], header, main, [data-notices]";

/** The part an element starts, or null when it belongs to the part around it. */
function regionAt(el: Element, now: UiRegion): UiRegion | null {
  if (now === "front") return null;
  if (el.matches(FRONT)) return "front";
  if (!el.matches(PANELS)) return null;
  if (el.matches("[data-notices]")) return "messages";
  if (el.tagName === "ASIDE" && now === "page") {
    const label = el.getAttribute("aria-label");
    return label === "Files" ? "sidebar" : label === "Search" ? "search" : "panel";
  }
  if (el.matches("[role=tablist]") && !el.closest("[data-fv-file], [data-page]") && now !== "panel") return "tabs";
  if (now !== "page") return null;
  if (el.tagName === "HEADER") return "top";
  return el.tagName === "MAIN" ? "document" : null;
}

/** The second side is a section beside the main one. */
const startsSide = (el: Element): boolean => el.tagName === "SECTION" && el.previousElementSibling?.previousElementSibling?.tagName === "MAIN";

const isInline = (el: Element): boolean => /^(inline|contents|ruby)/.test(getComputedStyle(el).display);

export function isHidden(el: Element): boolean {
  if (el.matches("script, style, template, noscript, [hidden]")) return true;
  const style = getComputedStyle(el);
  return style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || (style as { contentVisibility?: string }).contentVisibility === "hidden";
}

/** Words for screen readers alone, squeezed into a dot. */
function forReadersOnly(el: Element): boolean {
  const { position, overflow } = getComputedStyle(el);
  return position === "absolute" && /hidden|clip/.test(overflow) && el.clientWidth <= 1 && el.clientHeight <= 1;
}

/** Whether any of it is in sight: in the window and in every box that scrolls around it. */
export function inSight(el: Element): boolean {
  let { left, top, right, bottom } = el.getBoundingClientRect();
  if (right <= left || bottom <= top) return false;
  for (let box = el.parentElement; box; box = box.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(box).overflow)) continue;
    const r = box.getBoundingClientRect();
    [left, top, right, bottom] = [Math.max(left, r.left), Math.max(top, r.top), Math.min(right, r.right), Math.min(bottom, r.bottom)];
    if (right <= left || bottom <= top) return false;
  }
  return right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;
}

/** Children as they are drawn: through a shadow root and its slots. */
function childrenOf(el: Element): Node[] {
  if (el.shadowRoot) return [...el.shadowRoot.childNodes];
  if (el instanceof HTMLSlotElement) {
    const given = el.assignedNodes();
    if (given.length) return given;
  }
  // The browser keeps the text of a closed fold in the page.
  if (el instanceof HTMLDetailsElement && !el.open) return [...el.children].filter((c) => c.tagName === "SUMMARY");
  return [...el.childNodes];
}

/** A box with more in it than it shows. */
export function scrolls(el: Element): boolean {
  const style = getComputedStyle(el);
  const down = el.scrollHeight - el.clientHeight > 4 && /auto|scroll/.test(style.overflowY);
  const across = el.scrollWidth - el.clientWidth > 4 && /auto|scroll/.test(style.overflowX);
  return (down || across) && el.clientHeight > 0;
}

export function scrollText(el: Element): string {
  const room = el.scrollHeight - el.clientHeight;
  if (room > 4) {
    const at = Math.min(100, Math.round((el.scrollTop / room) * 100));
    return at <= 0 ? "at the top, more below" : at >= 100 ? "at the bottom" : `${at}% down, more below`;
  }
  const across = el.scrollWidth - el.clientWidth;
  if (across <= 4) return "all in sight";
  const at = Math.min(100, Math.round((el.scrollLeft / across) * 100));
  return at <= 0 ? "more to the right" : at >= 100 ? "at the right end" : `${at}% to the right`;
}

const UNDER_MOUSE = "shows under the mouse";

/** The control's line without its ref: `button "Save", disabled`. */
const labelOf = (el: Element): string => `${roleOf(el)} ${quote(nameOf(el))}`;

export function controlLine(el: Element): { text: string; ref: string; label: string; underMouse?: true } {
  const label = labelOf(el);
  const ref = refOf(el);
  const tip = squash(el.getAttribute("title") ?? "");
  const name = nameOf(el);
  const states = statesOf(el);
  if (el.tagName === "IFRAME") states.push(`from ${hostOf(el as HTMLIFrameElement)}; what is in it can't be read or used from here`);
  const row = el.closest("[draggable=true]");
  // The row's own name, not the small buttons in it.
  if (row && (row === el || [...row.querySelectorAll("*")].find(isControl) === el) && !(row !== el && isControl(row))) states.push("can be dragged");
  // The tip says more than the name: a file's whole path.
  if (tip && cut(tip) !== name && disabledWhy(el) === null) states.push(`tip ${quote(cut(tip))}`);
  const underMouse = getComputedStyle(el).opacity === "0" && !el.matches("input");
  if (underMouse) states.push(UNDER_MOUSE);
  return { text: [`${label} [${ref}]`, ...states].join(", "), ref, label, ...(underMouse && { underMouse }) };
}

const hostOf = (frame: HTMLIFrameElement): string => {
  try {
    return new URL(frame.src).host || "nowhere";
  } catch {
    return "nowhere";
  }
};

/** The whole page, or one element, as lines. */
export function read(root: Element = document.body, opts: { visible?: boolean; whole?: boolean } = {}): Line[] {
  const lines: Line[] = [];
  const appRoot = document.getElementById("root");

  interface Place {
    region: UiRegion;
    depth: number;
    content: boolean;
    /** Inside a control whose name holds the text already. */
    named: boolean;
  }

  const add = (at: Place, text: string, more: Partial<Line> = {}): void => void lines.push({ text, region: at.region, depth: Math.min(at.depth, MAX_DEPTH), content: at.content, ...more });

  /** The text of a run of inline elements is one line; the controls in it come below it. */
  const inline = (nodes: Node[], at: Place): void => {
    let text = "";
    const inside: Element[] = [];
    const collect = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) return void (text += node.nodeValue ?? "");
      if (!(node instanceof Element) || isHidden(node)) return;
      if (node.tagName === "BR") return void (text += " ");
      if (node.tagName === "IMG") return void (text += imageText(node as HTMLImageElement));
      if (node.tagName.toLowerCase() === "svg") return void (text += drawing(node));
      if (node.getAttribute("aria-hidden") === "true" && !at.content) return;
      if (isControl(node)) {
        inside.push(node);
        // A link is part of the sentence; a button beside it is not.
        if (roleOf(node) === "link") text += textIn(node);
        return;
      }
      // Two words with a gap between their boxes, not one.
      const { marginLeft, paddingLeft } = getComputedStyle(node);
      if (/\S$/.test(text) && (parseFloat(marginLeft) > 0 || parseFloat(paddingLeft) > 0)) text += " ";
      for (const child of childrenOf(node)) collect(child);
    };
    for (const node of nodes) collect(node);
    const line = squash(text);
    const only = inside.length === 1 && squash(nameOf(inside[0]!)) === line;
    if (line && !at.named && !only) add(at, cut(line, MAX_TEXT));
    const below = line && !at.named && !only && inside.length > 0 ? { ...at, depth: at.depth + 1 } : at;
    for (const el of inside) walk(el, below);
  };

  const children = (el: Element, at: Place): void => {
    let run: Node[] = [];
    const flush = (): void => {
      if (run.length) inline(run, at);
      run = [];
    };
    for (const node of childrenOf(el)) {
      const inlineNode = node.nodeType === Node.TEXT_NODE || (node instanceof Element && (node.tagName === "BR" || node.tagName === "IMG" || (isInline(node) && !holdsBlocks(node))));
      if (inlineNode) run.push(node);
      else if (node instanceof Element) {
        flush();
        walk(node, at);
      }
    }
    flush();
  };

  const walk = (el: Element, from: Place): void => {
    if (isHidden(el) || el.tagName === "BR") return;
    let at = from;
    if (el.parentElement === document.body && el !== appRoot && appRoot && at.region === "page") at = { ...at, region: "front", depth: 0 };
    const region = regionAt(el, at.region);
    if (region) at = { region, depth: 0, content: false, named: false };
    if (!at.content && el.matches("[data-fv-file]") && !el.closest("[data-page]")) at = { ...at, content: true };
    if (at.region === "page" && (startsSide(el) || el.matches("main + [role=separator]"))) at = { ...at, region: "document" };
    if (at.region === "document" && (startsSide(el) || el.tagName === "MAIN") && document.querySelector("main + [role=separator], main ~ section")) add({ ...at, depth: 0 }, el.tagName === "MAIN" ? "Left side:" : "Right side:");
    // What lies behind an open dialog is marked hidden too, but it is there.
    if (el.getAttribute("aria-hidden") === "true" && !at.content && !el.matches("[data-base-ui-inert]") && !el.querySelector("input, textarea")) return;
    if (opts.visible && el !== root && !inSight(el) && getComputedStyle(el).display !== "contents") return;

    if (forReadersOnly(el)) return;

    if (el.matches(EDITOR)) return editorLines(el, at);
    if (el.matches("[data-base-ui-focus-guard]")) return;
    if (el.matches("[role=dialog], [role=alertdialog], [role=menu]")) {
      const name = nameFromParts(el);
      add(at, `${roleOf(el)}${name && ` ${quote(name)}`}`, { same: refOf(el) });
      at = { ...at, depth: at.depth + 1 };
    }
    const tag = el.tagName.toLowerCase();
    if (tag === "svg" || tag === "canvas") {
      const text = tag === "svg" ? squash(drawing(el)) : `[picture ${quote(nameOf(el) || "canvas")}]`;
      if (text && !at.named) add(at, text);
      return;
    }
    // A box around one button, there for its tip: the button says it all.
    if (isControl(el) && !(nameOf(el) === "" && [...el.querySelectorAll("*")].some(isControl))) {
      const { text, ...found } = controlLine(el);
      add(at, text, found);
      if (tag === "select" || tag === "iframe" || el.matches("input, textarea")) return;
      return children(el, { ...at, depth: at.depth + 1, named: true });
    }
    if (scrolls(el)) {
      const label = `scroll area ${quote(nameOf(el).length > 40 ? "" : nameOf(el))}`;
      const ref = refOf(el);
      if (!at.named) add(at, `scroll area [${ref}], ${scrollText(el)}`, { ref, label });
    }
    if (el.matches("h1, h2, h3, h4, h5, h6, [role=heading]")) {
      const text = squash(textIn(el));
      if (text) add(at, `heading ${el.getAttribute("aria-level") ?? el.tagName.slice(1)} ${quote(cut(text, MAX_TEXT))}`);
      return children(el, { ...at, depth: at.depth + 1, named: true });
    }
    if (el.matches("tr, [role=row]")) {
      const cells = [...el.children].filter((c) => !isHidden(c)).map((c) => cut(squash(textIn(c)), 80));
      if (!at.named && cells.some(Boolean)) add(at, `row ${cells.join(" | ")}`);
      return children(el, { ...at, depth: at.depth + 1, named: true });
    }
    if (tag === "pre" && at.content && !at.named) {
      for (const line of (el.textContent ?? "").replace(/\n$/, "").split("\n")) add(at, `code ${cut(line, MAX_TEXT)}`);
      return children(el, { ...at, depth: at.depth + 1, named: true });
    }
    if (el.matches("[role=alert], [role=status]") && squash(textIn(el))) {
      add(at, `${el.getAttribute("role") === "alert" ? "error" : "message"} ${quote(cut(squash(textIn(el)), MAX_TEXT))}`);
      return children(el, { ...at, depth: at.depth + 1, named: true });
    }
    children(el, at);
  };

  const editorLines = (el: Element, at: Place): void => {
    const editor = editorAt(el);
    const ref = refOf(el);
    if (!editor) {
      add(at, `text editor [${ref}], still loading`, { ref, label: "text editor" });
      return widgets(el, at);
    }
    add(at, `text editor [${ref}], ${editor.summary}`, { ref, label: "text editor" });
    const { lines: text, first } = editor.lines(opts.whole ? null : EDITOR_LINES);
    // In a compare tab, a line that differs from the other side says how: "-" only here on the left, "+" only here on the right.
    text.forEach((line, i) => add({ ...at, content: true, depth: at.depth + 1 }, `${first + i}${editor.marks.has(first + i) ? ` ${editor.marks.get(first + i)}` : ""}: ${line}`, { same: line }));
    if (text.length < editor.count) add({ ...at, depth: at.depth + 1 }, `(lines ${first} to ${first + text.length - 1} of ${editor.count}; all of them: filemark ui snapshot --ref ${ref})`);
    widgets(el, at);
  };

  /** The find bar and the other boxes over an editor's text; a closed one is moved out of sight. */
  const widgets = (el: Element, at: Place): void => {
    for (const box of el.querySelectorAll(EDITOR_WIDGETS)) {
      for (const widget of box.children) if (widget.getAttribute("aria-hidden") !== "true" && inSight(widget)) walk(widget, { ...at, content: false, depth: at.depth + 1 });
    }
  };

  const start: Place = { region: "page", depth: 0, content: root !== document.body && !!root.closest("[data-fv-file]") && !root.closest("[data-page]"), named: false };
  if (root === document.body) children(root, start);
  else walk(root, start);
  return lines;
}

const holdsBlocks = (el: Element): boolean => !isControl(el) && el.tagName.toLowerCase() !== "svg" && [...el.children].some((c) => (!isInline(c) && getComputedStyle(c).display !== "none") || holdsBlocks(c));

const imageText = (img: HTMLImageElement): string => ` [picture ${quote(img.alt || img.title || img.src.split("/").pop()?.slice(0, 60) || "")}] `;

/** The words in a drawing, such as a diagram; an icon has none. */
function drawing(svg: Element): string {
  if (svg.getAttribute("aria-hidden") === "true" && !svg.querySelector("text, foreignObject")) return "";
  const words = [...svg.querySelectorAll("text, foreignObject")].map((t) => squash(t.textContent ?? "")).filter(Boolean);
  const title = svg.getAttribute("aria-label") || svg.querySelector("title")?.textContent || "";
  if (!words.length && !title) return "";
  return ` [drawing ${quote(cut(squash([title, ...new Set(words)].filter(Boolean).join(" · ")), MAX_TEXT))}] `;
}

/** A dialog's title, which it names by id. */
export const nameFromParts = (el: Element): string => {
  const by = el.getAttribute("aria-label") ?? document.getElementById(el.getAttribute("aria-labelledby") ?? "")?.textContent;
  return cut(squash(by || el.querySelector("h1, h2, h3, [data-slot=dialog-title]")?.textContent || ""));
};

/** The dialog that keeps the rest of the window from being used, if any. */
export const modal = (): Element | null =>
  [...document.querySelectorAll("[data-slot=dialog-content], [data-slot=sheet-content], [aria-modal=true]")].filter((el) => !isHidden(el)).at(-1) ?? null;

const indented = (l: Line): string => `${l.content ? "│ " : ""}${"  ".repeat(l.depth)}${l.text}`;

const HEADS: Record<UiRegion, string> = { front: "In front", messages: "Messages", top: "Top bar", sidebar: "Sidebar", search: "Search panel", tabs: "Tabs", document: "Document", panel: "Side panel", page: "Window" };

export function takeSnapshot(show: UiShow): PageSnapshot {
  const root = show.ref ? find(show.ref) : undefined;
  let lines = read(root, { visible: show.visible, whole: !!show.ref });
  // Every row of the sidebar has some: they would be half the answer. One asked for by its ref stays.
  const isLeftOut = (l: Line): boolean => !show.hover && l.underMouse === true && l.ref !== show.ref;
  const regions: Partial<Record<UiRegion, number>> = {};
  for (const l of lines) if (!isLeftOut(l)) regions[l.region] = (regions[l.region] ?? 0) + 1;
  let behind: UiRegion[] = [];
  if (show.region) lines = lines.filter((l) => l.region === show.region);
  else if (!root && !show.text && modal()) {
    behind = REGION_ORDER.filter((r) => regions[r] && r !== "front" && r !== "messages");
    lines = lines.filter((l) => l.region === "front" || l.region === "messages");
  }
  if (show.text) {
    const wanted = show.text.toLowerCase();
    lines = lines.filter((l) => l.text.toLowerCase().includes(wanted));
  }
  const underMouse = lines.filter(isLeftOut).length;
  lines = lines.filter((l) => !isLeftOut(l));
  if (!root) lines = REGION_ORDER.flatMap((r) => lines.filter((l) => l.region === r));
  const total = lines.length;
  const shown = lines.slice(show.skip, show.skip + show.limit);
  const out: string[] = [];
  let region: UiRegion | null = null;
  for (const l of shown) {
    if (!root && l.region !== region) out.push(`== ${HEADS[l.region]} ==`);
    region = l.region;
    out.push(indented(l));
    if (l.ref && l.label) sawAs(l.ref, l.label);
  }
  return { lines: out, total, underMouse, behind, regions, next: nextNumber() };
}

export interface Change {
  text: string;
  line: Line;
}

/** Buttons that come and go with the mouse are no change. */
const steady = (l: Line): string => l.text.replace(`, ${UNDER_MOUSE}`, "");

/** What differs between two readings: `+` new, `-` gone, `~` changed. */
export function changesBetween(before: Line[], after: Line[]): Change[] {
  const out: Change[] = [];
  const add = (mark: string, line: Line): void => void out.push({ text: `${mark} ${indented(line)}`, line });
  const was = new Map(before.filter((l) => l.ref).map((l) => [l.ref!, l]));
  const plain = new Map<string, number>();
  const key = (l: Line): string => `${l.region}\n${l.same ?? l.text}`;
  for (const l of before) if (!l.ref) plain.set(key(l), (plain.get(key(l)) ?? 0) + 1);
  const ordered = REGION_ORDER.flatMap((r) => after.filter((l) => l.region === r));
  for (const l of ordered) {
    if (l.ref) {
      const old = was.get(l.ref);
      was.delete(l.ref);
      if (old && steady(old) === steady(l)) continue;
      add(old ? "~" : "+", l);
    } else {
      const left = plain.get(key(l)) ?? 0;
      if (left > 0) plain.set(key(l), left - 1);
      else add("+", l);
    }
  }
  // A closed menu or dialog is one line; what was in it went with it.
  let closed: Line | null = null;
  const text: Line[] = [];
  for (const l of before) {
    if (closed && l.region === "front" && l.depth > closed.depth) continue;
    closed = null;
    if (l.ref ? was.has(l.ref) : (plain.get(key(l)) ?? 0) > 0) {
      if (!l.ref) plain.set(key(l), plain.get(key(l))! - 1);
      if (l.content) {
        text.push(l);
        continue;
      }
      add("-", l);
      if (l.region === "front" && /^(alert)?(dialog|menu)( |$)/.test(l.text)) closed = l;
    }
  }
  if (text.length <= FEW_GONE) for (const l of text) add("-", l);
  else out.push({ text: `- (${text.length} lines of the file's text)`, line: { ...text[0]!, ref: "", label: "" } });
  return out;
}

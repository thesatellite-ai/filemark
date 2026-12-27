/** What an element is called and in what state it is, as a person would say it. */

const MAX_NAME = 120;
const MAX_CHOICES = 12;

export const squash = (text: string): string => text.replace(/\s+/g, " ").trim();
export const cut = (text: string, max = MAX_NAME): string => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** Kinds of controls, by tag, role or what they do. */
const CONTROLS = [
  "button",
  "a[href]",
  "input:not([type=hidden])",
  "textarea",
  "select",
  "summary",
  "iframe",
  '[contenteditable=""]',
  "[contenteditable=true]",
  ...["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "option", "checkbox", "radio", "switch", "slider", "combobox", "textbox", "searchbox", "treeitem"].map((r) => `[role=${r}]`),
  "[role=separator][tabindex]",
  "[role=separator][title]",
].join(",");

/** The editor's own elements stand behind one line, see snapshot.ts. */
export const EDITOR = ".monaco-editor";
/** What the editor shows over its text (find and replace, suggestions, hovers):
 *  controls of their own, read and used like any other. */
export const EDITOR_WIDGETS = ".overlayWidgets, .contentWidgets, .overflowingContentWidgets, .overflowingOverlayWidgets";

export function isControl(el: Element): boolean {
  if (el.matches(CONTROLS)) return true;
  if (el.closest(EDITOR)) return false;
  // Something with its own click, shown by the hand cursor it starts.
  const parent = el.parentElement;
  return el instanceof HTMLElement && !!parent && getComputedStyle(el).cursor === "pointer" && getComputedStyle(parent).cursor !== "pointer" && !el.closest("label, svg");
}

const INPUT_ROLES: Record<string, string> = { checkbox: "checkbox", radio: "radio", range: "slider", button: "button", submit: "button", reset: "button", date: "date field", color: "colour field", file: "file field", number: "number field", search: "text field" };

export function roleOf(el: Element): string {
  const role = el.getAttribute("role");
  if (role && role !== "presentation" && role !== "none") return role === "combobox" && el instanceof HTMLInputElement ? "text field" : role === "textbox" || role === "searchbox" ? "text field" : role;
  if (el instanceof HTMLInputElement) return INPUT_ROLES[el.type] ?? "text field";
  switch (el.tagName) {
    case "BUTTON":
      return "button";
    case "A":
      return "link";
    case "TEXTAREA":
      return "text field";
    case "SELECT":
      return "select";
    case "SUMMARY":
      return "fold";
    case "IFRAME":
      return "outside frame";
    default:
      return el instanceof HTMLElement && el.isContentEditable ? "text field" : "clickable";
  }
}

const isField = (el: Element): boolean => el.matches("input, textarea, select");

/** The text a person reads in it, without what is hidden or another control. */
export function textIn(el: Element, top = el): string {
  let out = "";
  for (const node of el.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out += node.nodeValue ?? "";
    else if (node instanceof Element) {
      if (node.matches("script, style, [aria-hidden=true], [hidden]") || node.closest("svg")) continue;
      if (node !== top && isNested(node)) continue;
      const inside = node instanceof HTMLImageElement ? node.alt : textIn(node, top);
      // "Rename" and "F2" in two boxes are two words.
      out += `${/\S$/.test(out) && getComputedStyle(node).display !== "inline" ? " " : ""}${inside}`;
      if (node.tagName === "BR") out += " ";
    }
  }
  return out;
}

const isNested = (el: Element): boolean => el.matches("button, a[href], input, textarea, select, [role=button], [role=switch], [role=checkbox]");

const textOfIds = (ids: string | null): string => (ids ?? "").split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || "").join(" ");

export function nameOf(el: Element): string {
  const label = el.getAttribute("aria-label") || textOfIds(el.getAttribute("aria-labelledby"));
  if (label.trim()) return cut(squash(label));
  if (isField(el)) {
    const field = el as HTMLInputElement;
    const own = field.labels?.length ? textIn(field.labels[0]!) : "";
    const button = ["button", "submit", "reset"].includes(field.type) ? field.value : "";
    // A check box in a line of text is called by that line.
    const line = ["checkbox", "radio"].includes(field.type) ? (field.closest("li, tr, [role=row]") ?? field.parentElement) : null;
    return cut(squash(button || own || field.placeholder || field.title || (line ? textIn(line) : "") || nearText(field)));
  }
  // A list box shows its choice; what it is for stands beside it.
  if (el.getAttribute("role") === "combobox") {
    const near = nearText(el);
    if (near) return cut(near);
  }
  const text = squash(textIn(el));
  if (text) return cut(text);
  const title = el.getAttribute("title") || el.querySelector("img[alt]")?.getAttribute("alt") || el.querySelector("svg title")?.textContent || "";
  return cut(squash(title));
}

/** A setting's switch or field has its words beside it, not in a label. */
function nearText(el: Element): string {
  for (let box = el.parentElement, up = 0; box && up < 4; box = box.parentElement, up++) {
    const text = squash(textIn(box));
    if (text) return text;
  }
  return "";
}

/** The rest of what a person sees: a path in the tip, a ref to the state. */
export function statesOf(el: Element): string[] {
  const out: string[] = [];
  const aria = (name: string): string | null => el.getAttribute(`aria-${name}`);
  const input = el instanceof HTMLInputElement ? el : null;
  if (input && ["checkbox", "radio"].includes(input.type)) out.push(input.indeterminate ? "partly checked" : input.checked ? "checked" : "not checked");
  else if (aria("checked")) out.push({ true: "checked", mixed: "partly checked" }[aria("checked")!] ?? "not checked");
  else if (el instanceof HTMLSelectElement) {
    out.push(`value ${quote(el.selectedOptions[0]?.text ?? "")}`);
    const names = [...el.options].map((o) => squash(o.text));
    out.push(`choices: ${names.slice(0, MAX_CHOICES).join(", ")}${names.length > MAX_CHOICES ? `, and ${names.length - MAX_CHOICES} more` : ""}`);
  } else if (isField(el) && !(input && ["button", "submit", "reset"].includes(input.type))) {
    const value = input?.type === "file" ? "" : (el as HTMLInputElement).value;
    out.push(value ? `value ${quote(cut(value))}` : "empty");
  }
  else if (aria("valuenow")) out.push(`value ${aria("valuenow")}`);
  else if (el.getAttribute("role") === "combobox") out.push(`value ${quote(cut(squash(textIn(el))))}`);
  if (aria("expanded")) out.push(aria("expanded") === "true" ? "open" : "closed");
  else if (el.tagName === "SUMMARY") out.push((el.parentElement as HTMLDetailsElement | null)?.open ? "open" : "closed");
  if (aria("selected") === "true") out.push("selected");
  if (aria("pressed")) out.push(aria("pressed") === "true" ? "on" : "off");
  if (aria("current") && aria("current") !== "false") out.push("current");
  if (aria("haspopup") && aria("haspopup") !== "false") out.push("opens a menu");
  if ((el as HTMLInputElement).readOnly) out.push("read only");
  if (aria("invalid") === "true") out.push(`error: ${squash(textOfIds(el.getAttribute("aria-errormessage") ?? el.getAttribute("aria-describedby"))) || "not valid"}`);
  const off = disabledWhy(el);
  if (off !== null) out.push(off && cut(off) !== nameOf(el) ? `disabled: ${off}` : "disabled");
  if (el === document.activeElement) out.push("focused");
  return out;
}

export const quote = (text: string): string => JSON.stringify(text);

/** Why a control can't be used: its tip, "" when it has none, null when it can. */
export function disabledWhy(el: Element): string | null {
  const off = el.closest("[aria-disabled=true], [data-disabled=true], [data-disabled='']") ?? (el.matches(":disabled") ? el : null);
  if (!off) return null;
  const why = off.getAttribute("title") || textOfIds(off.getAttribute("aria-describedby"));
  return squash(why);
}

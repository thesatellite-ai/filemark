/** The page's own dialogs. A hidden (headless) app must never open them: each
 *  one is a native box on the Mac's screen, even for an offscreen window. */
export type PageDialog = "alert" | "confirm" | "prompt" | "print" | "picker";
export const PAGE_DIALOGS: readonly PageDialog[] = ["alert", "confirm", "prompt", "print", "picker"];

/** Asks the main process instead of the Mac. null is Cancel; a text is OK, and
 *  is what prompt returns. */
export type PageDialogAsk = (kind: PageDialog, text: string) => string | null;

/**
 * Puts `ask` in place of the page's alert, confirm, prompt and print. It runs
 * inside the page through contextBridge.executeInMainWorld, which sends only
 * the function's text, so it may use nothing but its argument.
 */
export function replacePageDialogs(ask: PageDialogAsk): void {
  window.alert = (text?: unknown) => void ask("alert", String(text ?? ""));
  window.confirm = (text?: unknown) => ask("confirm", String(text ?? "")) !== null;
  window.prompt = (text?: unknown) => ask("prompt", String(text ?? ""));
  window.print = () => void ask("print", "");
}

/**
 * Keeps the page's native pickers shut: a <select>'s list, the date, time,
 * colour and file pickers and a <datalist>'s suggestions are each a window of
 * their own on the Mac, even for an offscreen page. Each attempt is told to
 * `ask` ("picker") instead. A test sets a value directly (value + change
 * event). Runs inside the page like replacePageDialogs, so it may use nothing
 * but its argument.
 */
export function blockPagePickers(ask: PageDialogAsk): void {
  const PICKERS = "select, input[type=date], input[type=time], input[type=datetime-local], input[type=month], input[type=week], input[type=color], input[type=file]";
  // Keys that open a focused picker; typing in a date field still works.
  const OPENING_KEYS = [" ", "Enter", "F4", "ArrowDown", "ArrowUp"];
  const describe = (el: Element): string => `${el.tagName.toLowerCase()}${el instanceof HTMLInputElement ? ` type=${el.type}` : ""}`;
  const stop = (event: Event): void => {
    const el = event.target instanceof Element ? event.target.closest(PICKERS) : null;
    if (!el || (event instanceof KeyboardEvent && !OPENING_KEYS.includes(event.key))) return;
    event.preventDefault();
    if (event.type !== "click") ask("picker", `${event.type} on ${describe(el)}`);
  };
  for (const type of ["mousedown", "click", "keydown"]) window.addEventListener(type, stop, true);
  // A datalist shows its suggestions as a native list too: the input loses it.
  window.addEventListener(
    "focusin",
    (event) => {
      if (!(event.target instanceof HTMLInputElement) || !event.target.hasAttribute("list")) return;
      event.target.removeAttribute("list");
      ask("picker", "datalist");
    },
    true,
  );
  const showPicker = function (this: Element): void {
    ask("picker", `showPicker on ${describe(this)}`);
  };
  HTMLInputElement.prototype.showPicker = showPicker;
  HTMLSelectElement.prototype.showPicker = showPicker;
  // The file system pickers and the share sheet are Mac windows as well.
  for (const name of ["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"]) {
    Object.defineProperty(window, name, {
      configurable: true,
      value: () => {
        ask("picker", name);
        return Promise.reject(new DOMException("No pickers in a hidden app", "AbortError"));
      },
    });
  }
  Object.defineProperty(Navigator.prototype, "share", {
    configurable: true,
    value: () => {
      ask("picker", "share");
      return Promise.reject(new DOMException("No share sheet in a hidden app", "AbortError"));
    },
  });
  // A file, colour or date input's click() from a script opens its picker too.
  const click = HTMLElement.prototype.click;
  HTMLInputElement.prototype.click = function (this: HTMLInputElement): void {
    if (this.matches(PICKERS)) ask("picker", `click() on ${describe(this)}`);
    else click.call(this);
  };
}

/** What a replaced dialog answers, from the test's setting: unset or empty is
 *  Cancel. alert and print have nothing to answer. */
export function pageDialogAnswer(kind: PageDialog, answer: string | undefined): string | null {
  if (kind === "alert" || kind === "print" || kind === "picker" || !answer) return null;
  return answer;
}

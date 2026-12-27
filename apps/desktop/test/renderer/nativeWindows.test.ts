import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { blockPagePickers, type PageDialogAsk } from "../../src/shared/pageDialogs";

// A hidden (test) app must never put a window on the Mac's screen. Menus,
// pickers and dialogs are each a window of their own, even for an offscreen
// page, so a hidden app records them instead or keeps them shut.

const APPS = join(__dirname, "../../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" ? [] : files(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe("ways a window reaches the Mac's screen", () => {
  const main = files(join(APPS, "desktop/src")).map((path) => ({ path: relative(join(APPS, "desktop/src"), path), text: readFileSync(path, "utf8") }));

  // Each way, and the one file allowed to use it, which keeps it away from a
  // hidden app. A new way, or a use somewhere else, fails here until it is
  // handled there too.
  const WAYS: [RegExp, string | null][] = [
    [/new BrowserWindow\b/, "main/windows.ts"],
    [/\bdialog\.\w+/, "main/screen.ts"],
    [/\bshell\.\w+/, "main/screen.ts"],
    [/\bapp\.dock\b/, "main/screen.ts"],
    // The share menu, recorded instead in a hidden app.
    [/\bMenu\.popup|\.popup\(|new ShareMenu\b/, "main/screen.ts"],
    [/new (Notification|Tray|TouchBar)\b/, null],
    [/setBadge|setContextMenu|dock\.setMenu|showAboutPanel|desktopCapturer|startDrag|showDefinitionForSelection|\.print\(\{|contents\.print\(/, null],
  ];

  it.each(WAYS.map(([way, allowed]) => [String(way), way, allowed] as const))("%s is used only where a hidden app is kept from it", (_, way, allowed) => {
    const users = main.filter((f) => way.test(f.text)).map((f) => f.path);
    expect(users.filter((path) => path !== allowed)).toEqual([]);
  });

  it("menu items that macOS carries out itself are made only where a hidden app records them", () => {
    // These open a panel, change other apps or show windows (About, Services, full screen, Window menu).
    const SYSTEM = /role: "(about|services|hideOthers|unhide|togglefullscreen|windowMenu|minimize|zoom|front|close|startSpeaking|shareMenu|recentDocuments)"/;
    expect(main.filter((f) => SYSTEM.test(f.text) && f.path !== "main/screen.ts").map((f) => f.path)).toEqual([]);
  });

  it("every input type in the pages is either no picker or one that is kept shut", () => {
    const pages = [join(APPS, "desktop/src/renderer"), join(APPS, "chrome-ext/src"), join(APPS, "../packages")].flatMap(files);
    const NO_PICKER = new Set(["text", "search", "number", "checkbox", "radio", "range", "password", "email", "url", "tel", "hidden", "submit", "button", "reset"]);
    const kept = blockPagePickers.toString();
    const types = new Set(pages.flatMap((path) => [...readFileSync(path, "utf8").matchAll(/<input[^>]*?\btype="(\w[\w-]*)"/g)].map((m) => m[1]!)));
    expect([...types].filter((t) => !NO_PICKER.has(t) && !kept.includes(`input[type=${t}]`))).toEqual([]);
  });
});

describe("a hidden app's pickers", () => {
  const ask = vi.fn<PageDialogAsk>(() => null);
  blockPagePickers(ask);
  const add = (html: string): HTMLElement => {
    document.body.innerHTML = html;
    return document.body.firstElementChild as HTMLElement;
  };
  const fire = (el: Element, event: Event): boolean => !el.dispatchEvent(event);
  afterAll(() => (document.body.innerHTML = ""));

  it("a select's list, a date or colour picker does not open, and is recorded", () => {
    for (const html of ["<select><option>a</option></select>", '<input type="date">', '<input type="color">', '<input type="file">']) {
      ask.mockClear();
      const el = add(html);
      expect(fire(el, new MouseEvent("mousedown", { bubbles: true, cancelable: true }))).toBe(true);
      expect(fire(el, new MouseEvent("click", { bubbles: true, cancelable: true }))).toBe(true);
      expect(fire(el, new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }))).toBe(true);
      expect(ask.mock.calls.map(([kind]) => kind)).toEqual(["picker", "picker"]);
    }
  });

  it("other keys and other inputs are left alone", () => {
    const select = add("<select><option>a</option></select>");
    expect(fire(select, new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true }))).toBe(false);
    const text = add('<input type="text">');
    expect(fire(text, new MouseEvent("mousedown", { bubbles: true, cancelable: true }))).toBe(false);
  });

  it("from a script: showPicker, click() on a picker and the file pickers ask instead", async () => {
    ask.mockClear();
    (add('<input type="date">') as HTMLInputElement).showPicker();
    (add('<input type="file">') as HTMLInputElement).click();
    await expect((window as unknown as { showOpenFilePicker(): Promise<unknown> }).showOpenFilePicker()).rejects.toThrow();
    await expect(navigator.share({ text: "x" })).rejects.toThrow();
    expect(ask.mock.calls.map(([, what]) => what)).toEqual(["showPicker on input type=date", "click() on input type=file", "showOpenFilePicker", "share"]);
  });

  it("a datalist's suggestions are taken away", () => {
    const input = add('<input list="names">') as HTMLInputElement;
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(input.hasAttribute("list")).toBe(false);
  });
});

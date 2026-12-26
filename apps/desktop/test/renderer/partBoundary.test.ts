import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PartBoundary, type PartBoundaryProps } from "@/app/shell/PartBoundary";
import { Overlays } from "../../src/renderer/src/Overlays";
import { useWindow, type Overlay } from "../../src/renderer/src/windowState";

// A part of the window that fails to draw shows an error in its own place;
// the tabs, documents and the other parts keep working.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { boom } = vi.hoisted(() => ({
  boom: (what: string) => () => {
    throw new Error(`${what} broke`);
  },
}));
vi.mock("../../src/renderer/src/CommandPalette", () => ({ CommandPalette: boom("The palette") }));
vi.mock("../../src/renderer/src/HelpPage", () => ({ HelpPage: boom("Help") }));
vi.mock("../../src/renderer/src/NewProject", () => ({ NewProject: boom("The form") }));
vi.mock("@/options/OptionsApp", () => ({ OptionsPanel: boom("Settings") }));

let draws = 0;
let broken = true;
function Part() {
  draws += 1;
  if (broken) throw new Error("Bad state");
  return createElement("p", null, "The part");
}

const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const show = (node: ReactNode) => act(async () => root.render(node));
const page = (props: Partial<PartBoundaryProps> = {}) =>
  createElement("div", null, createElement("nav", null, "Tabs"), createElement(PartBoundary, { name: "The sidebar", children: createElement(Part), ...props }));
const click = (text: string) =>
  act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === text)!.click());
const esc = (at: Element | Window) => act(async () => void at.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

beforeEach(() => {
  broken = true;
  draws = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterAll(() => root.unmount());

describe("a part that cannot be drawn", () => {
  it("says what failed in its own place, logs it, and the rest stays", async () => {
    await show(page());
    expect(host.textContent).toContain("Tabs");
    expect(host.textContent).toContain("The sidebar could not be shown.");
    expect(host.textContent).toContain("Bad state");
    expect(console.error).toHaveBeenCalledWith("The sidebar could not be drawn", expect.any(Error));
  });

  it("is drawn again only when asked, so it never loops", async () => {
    await show(page({ resetKey: "a" }));
    const tried = draws;
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect(draws).toBe(tried);
    await click("Try again");
    expect(draws).toBeGreaterThan(tried);
    expect(host.textContent).toContain("could not be shown");
    broken = false;
    await show(page({ resetKey: "b" }));
    expect(host.textContent).toContain("The part");
  });

  it("closes the part with its own close, then draws it again", async () => {
    const onClose = vi.fn(() => (broken = false));
    await show(page({ onClose, closeLabel: "Close the sidebar" }));
    await click("Close the sidebar");
    expect(onClose).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("The part");
  });

  it("floating, as a dialog of its own, closes with Esc too", async () => {
    const onClose = vi.fn();
    await show(page({ place: "float", onClose }));
    await esc(window);
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("dialogs that cannot be drawn", () => {
  const source = readFileSync(join(__dirname, "../../src/renderer/src/Overlays.tsx"), "utf8");
  const kinds = [...source.matchAll(/case "([\w-]+)":/g)].map((m) => m[1]!);

  it.each(kinds)("%s shows the error in its dialog, and Esc closes it", async (kind) => {
    useWindow.setState({ overlay: { kind } as Overlay });
    await show(createElement("div", null, createElement("nav", null, "Tabs"), createElement(Overlays)));
    const box = document.querySelector("[data-fv-part-error]");
    expect(box?.textContent).toContain("could not be shown.");
    expect(box?.closest("[role=dialog]")).not.toBeNull();
    expect(host.textContent).toContain("Tabs");
    await esc(box!);
    expect(useWindow.getState().overlay).toBeNull();
    await show(null);
  });
});

// A new panel or dialog must get the box too: this fails until it does.
describe("every part of the window has the box", () => {
  const read = (path: string) => readFileSync(join(__dirname, "../..", path), "utf8");

  it("each panel, palette, sidebar and pane of the shell", () => {
    const shell = read("../chrome-ext/src/app/shell/Shell.tsx");
    const unguarded = [...shell.matchAll(/<(\w*(?:Panel|Palette)|Sidebar|Pane)\b/g)]
      .filter((m) => !insideBox(shell, m.index) && !putsOwnBox(shell, m[1]!))
      .map((m) => m[1]);
    expect(unguarded).toEqual([]);
  });

  it("each dialog of the desktop app", () => {
    const overlays = read("src/renderer/src/Overlays.tsx");
    const cases = overlays.split(/case "[\w-]+":/).slice(1, -1);
    expect(cases.length).toBeGreaterThan(0);
    for (const body of cases) expect(body).toMatch(/^\s*return \(\s*<Layer\b/);
    expect(putsOwnBox(overlays, "Layer")).toBe(true);
  });
});

/** Inside an open <PartBoundary> at this point of the source. */
function insideBox(source: string, at: number): boolean {
  const before = source.slice(0, at);
  return before.split("<PartBoundary").length > before.split("</PartBoundary>").length;
}

/** A component of the same file whose own body draws the box. */
function putsOwnBox(source: string, name: string): boolean {
  const start = source.search(new RegExp(`function ${name}\\(`));
  if (start < 0) return false;
  const end = source.indexOf("\n}\n", start);
  return source.slice(start, end).includes("<PartBoundary");
}

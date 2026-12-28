import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FindBar } from "../../src/renderer/src/find/FindBar";
import { useFind } from "../../src/renderer/src/find/findInPage";

// Esc closed the find bar only while its field had the focus: after a jump to
// a match or `find --show`, `ui press escape` left it open.

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom has no highlights for the marks of the matches.
  vi.stubGlobal("CSS", { ...globalThis.CSS, escape: globalThis.CSS?.escape, highlights: new Map() });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(createElement(FindBar)));
  act(() => useFind.setState({ open: true, query: "Notes", wantFocus: false }));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useFind.setState({ open: false });
});

const escape = (on: Element): void => {
  act(() => void on.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
};

it("closes on Esc when the focus is in the page, not in the bar", () => {
  expect(host.querySelector("[role=search]")).not.toBeNull();
  (document.activeElement as HTMLElement | null)?.blur();
  escape(document.body);
  expect(useFind.getState().open).toBe(false);
  expect(host.querySelector("[role=search]")).toBeNull();
});

it("leaves Esc to another field that has the focus", () => {
  const field = document.createElement("input");
  document.body.append(field);
  escape(field);
  field.remove();
  expect(useFind.getState().open).toBe(true);
});

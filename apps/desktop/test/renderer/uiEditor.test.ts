import { beforeEach, describe, expect, it, vi } from "vitest";

/** A stand-in for the editor library: two editors, the sides of one compare tab. */
const fake = vi.hoisted(() => {
  const editor = (lines: string[]) => {
    let dom: Element | null = null;
    return {
      attach(el: Element) {
        dom = el;
      },
      getDomNode: () => dom,
      getContainerDomNode: () => dom ?? document.createElement("div"),
      getModel: () => ({ getLineCount: () => lines.length, getLinesContent: () => lines, getLineContent: (n: number) => lines[n - 1]!, getValue: () => lines.join("\n") }),
      getPosition: () => null,
      getSelection: () => null,
      getRawOptions: () => ({}),
      hasTextFocus: () => false,
      getVisibleRanges: () => [],
      focus: () => undefined,
    };
  };
  const left = editor(["# Plan", "Alice writes", "Bob checks"]);
  const right = editor(["# Plan", "Cedar writes", "Bob checks", "Done"]);
  const diff = {
    getOriginalEditor: () => left,
    getModifiedEditor: () => right,
    getLineChanges: () => [
      { originalStartLineNumber: 2, originalEndLineNumber: 2, modifiedStartLineNumber: 2, modifiedEndLineNumber: 2 },
      { originalStartLineNumber: 3, originalEndLineNumber: 0, modifiedStartLineNumber: 4, modifiedEndLineNumber: 4 },
    ],
  };
  return { left, right, diff, monaco: { editor: { getEditors: () => [left, right], getDiffEditors: () => [diff] } } };
});

vi.mock("../../src/renderer/src/editor/monaco/load", () => ({ monacoNow: () => fake.monaco, loadMonaco: async () => fake.monaco }));

const { uiRequests } = await import("../../src/renderer/src/requests/ui");
const { focus } = await import("../../src/renderer/src/ui/actions");

let next = 1;
function snap(more: object = {}): string[] {
  const s = uiRequests["ui.snapshot"]({ ask: "ui.snapshot", next, visible: false, skip: 0, limit: 200, prefix: "ed", ...more } as never) as { lines: string[]; next: number };
  next = s.next;
  return s.lines;
}

beforeEach(() => {
  Object.defineProperty(window, "innerHeight", { value: 5000, configurable: true });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return new DOMRect(0, [...document.querySelectorAll("*")].indexOf(this) * 10, 100, 10);
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return [this.getBoundingClientRect()] as unknown as DOMRectList;
  });
  Element.prototype.scrollIntoView = () => undefined;
});

/** An editor as the library draws it: the text, and boxes over it in their own layers. */
const editorHtml = (widgets: string) => `<div class="monaco-editor"><div class="overflow-guard"><textarea class="inputarea" aria-label="Editor content"></textarea>
  <div class="overlayWidgets">${widgets}</div></div><div class="overflowingContentWidgets"><div class="suggest-widget"><div role="option" aria-label="Alice">Alice</div></div></div></div>`;

describe("an editor in a snapshot", () => {
  it("lists the find and replace bar and its buttons with refs that type and click use", () => {
    document.body.innerHTML = `<div id="root"><main><div data-fv-file="f">${editorHtml(`<div class="find-widget">
      <textarea class="input" aria-label="Find"></textarea><textarea class="input" aria-label="Replace"></textarea>
      <div role="button" aria-label="Next Match (Enter)" tabindex="0"></div><div role="button" aria-label="Replace All (⌘⌥Enter)" tabindex="0"></div></div>
      <div class="closed-widget" aria-hidden="true"><textarea aria-label="Hidden"></textarea></div>`)}</div></main></div>`;
    const lines = snap();
    const find = lines.find((l) => l.includes('text field "Find"'));
    expect(find).toMatch(/text field "Find" \[ed\d+\]/);
    expect(lines.join("\n")).toMatch(/text field "Replace" \[ed\d+\]/);
    expect(lines.join("\n")).toMatch(/button "Replace All \(⌘⌥Enter\)" \[ed\d+\]/);
    // A suggestion list is a box over the text too.
    expect(lines.join("\n")).toMatch(/option "Alice" \[ed\d+\]/);
    expect(lines.join("\n")).not.toMatch(/Hidden/);
    // The field takes keys as a field of its own, not as the editor's text.
    const ref = /\[(ed\d+)\]/.exec(find!)![1]!;
    expect(focus({ ref, then: "replace" } as never)).toEqual({ how: "keys", label: expect.stringMatching(/^text field "Find"/) });
  });

  it("marks the lines of a compare tab that differ from the other side", () => {
    document.body.innerHTML = `<div id="root"><main><div data-compare-view><div class="monaco-editor" id="left"></div><div class="monaco-editor" id="right"></div></div></main></div>`;
    fake.left.attach(document.getElementById("left")!);
    fake.right.attach(document.getElementById("right")!);
    const lines = snap();
    expect(lines.join("\n")).toMatch(/left side of a compare, 2 differences, 1 line here marked -/);
    expect(lines.join("\n")).toMatch(/right side of a compare, 2 differences, 2 lines here marked \+/);
    expect(lines).toContain("│   1: # Plan");
    expect(lines).toContain("│   2 -: Alice writes");
    expect(lines).toContain("│   2 +: Cedar writes");
    expect(lines).toContain("│   4 +: Done");
    expect(lines).toContain("│   3: Bob checks");
  });
});

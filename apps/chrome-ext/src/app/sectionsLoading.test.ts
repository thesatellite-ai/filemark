// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { HEADINGS_EVENT, OPEN_FILES_EVENT, openFilesChanged, READ_ATTR, sectionHeadings, SECTIONS_ATTR, STALE_ATTR, stillReading, type SectionHeadings } from "@filemark/core";

// What the window says while a long file is still read (view show, ui state, the find count).
function sectioned(): { root: HTMLElement; body: HTMLElement } {
  const root = document.createElement("div");
  const body = document.createElement("div");
  body.setAttribute(SECTIONS_ATTR, "");
  root.append(body);
  return { root, body };
}

describe("a long file still being read", () => {
  it("is loading until read, and again while a newer version is read", () => {
    const { root, body } = sectioned();
    expect(stillReading(root)).toBe(true);
    body.setAttribute(READ_ATTR, "");
    expect(stillReading(root)).toBe(false);
    body.setAttribute(STALE_ATTR, "");
    expect(stillReading(root)).toBe(true);
  });

  it("a page with no long file is never loading", () => {
    expect(stillReading(document.createElement("div"))).toBe(false);
    expect(stillReading(null)).toBe(false);
  });

  it("lists every heading of the file, drawn or not, as the body answers", () => {
    const { root, body } = sectioned();
    const all = Array.from({ length: 5000 }, (_, i) => ({ key: `h-${i}`, text: `H${i}`, level: 2, hasSection: true }));
    let read = false;
    body.addEventListener(HEADINGS_EVENT, (e) => {
      const out = (e as CustomEvent<SectionHeadings>).detail;
      if (!read) out.known = false;
      else out.headings.push(...all);
    });
    expect(sectionHeadings(root)).toEqual({ headings: [], known: false });
    read = true;
    expect(sectionHeadings(root)).toEqual({ headings: all, known: true });
    expect(sectionHeadings(document.createElement("div"))).toBeNull();
  });

  it("tells the viewers which files are still open in a tab", () => {
    let got: string[] = [];
    window.addEventListener(OPEN_FILES_EVENT, (e) => (got = (e as CustomEvent<string[]>).detail));
    openFilesChanged(["a.md", "b.md"]);
    expect(got).toEqual(["a.md", "b.md"]);
  });
});

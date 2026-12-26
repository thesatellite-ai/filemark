import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocumentBoundary } from "@/app/shell/DocumentBoundary";

// A document that fails to draw must stay in its own place: the page around it
// keeps working, and the document is drawn again when it changes.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let broken = true;
function Doc() {
  if (broken) throw new Error("Bad table in line 3");
  return createElement("p", null, "The document");
}

function page(resetKey: string) {
  return createElement("div", null, createElement("nav", null, "Other tabs"), createElement(DocumentBoundary, { resetKey, children: createElement(Doc) }));
}

describe("a broken document", () => {
  const host = document.createElement("div");
  const root = createRoot(host);
  afterEach(() => vi.restoreAllMocks());

  it("shows what happened in its own place, and the rest of the page stays", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await act(async () => root.render(page("a:1")));
    expect(host.textContent).toContain("Other tabs");
    expect(host.textContent).toContain("This document could not be shown.");
    expect(host.textContent).toContain("Bad table in line 3");
    expect(host.textContent).toContain("Show raw text");
  });

  it("is drawn again when the file changes", async () => {
    broken = false;
    await act(async () => root.render(page("a:2")));
    expect(host.textContent).toContain("The document");
    expect(host.textContent).not.toContain("could not be shown");
  });
});

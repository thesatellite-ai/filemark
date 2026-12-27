import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress, type Project } from "../../src/shared/contract";
import { changesTabId, pageTabId } from "../../src/shared/pages";
import type { CheckAnswer, DecidedInfo, FileChanges, FileReview, NeedRow, ReviewCall, ReviewInfo } from "../../src/shared/requests/review";
import { bridge } from "../../src/renderer/src/bridge";
import { commandById, runCommand } from "../../src/renderer/src/commands";
import { createHost } from "../../src/renderer/src/host";
import { applySnapshots } from "../../src/renderer/src/library";
import "../../src/renderer/src/pages";
import { CheckPage, useCheck } from "../../src/renderer/src/review/CheckPage";
import { ChangesTab } from "../../src/renderer/src/review/ChangesTab";
import { countNeeds, needsChanged, useNeeds } from "../../src/renderer/src/review/needs";
import { NeedsButton, NeedsPage } from "../../src/renderer/src/review/NeedsPage";
import { ReviewBar } from "../../src/renderer/src/review/ReviewBar";
import { notesStore, reviewChanged, useReview } from "../../src/renderer/src/review/state";
import { useSplit } from "../../src/renderer/src/split";
import { useUnread, watchUnread } from "../../src/renderer/src/unread";
import { useWindow } from "../../src/renderer/src/windowState";

// The window's side of reviews, changes made outside Filemark, the document
// check and Needs you. The main process, which keeps it all, is played here.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project: Project = { id: "p1", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null };
const PLAN: FileAddress = { folderId: "f1", relPath: "docs/plan.md" };
const ID = fileId(PLAN);
const AT = new Date().toISOString();
const request: ReviewInfo = { id: "r-1", project: "Notes", state: "open", message: "Is the order right?", answer: "", at: AT, doneAt: null, cleared: false, files: [{ path: "/notes/docs/plan.md", file: PLAN, there: true }] };
const piece = (id: string, line: number, before: string[], after: string[]) => ({ id, heading: "Steps", line, oldLine: line, before, after });

let review: FileReview;
let changes: FileChanges | null;
let decided: DecidedInfo[];
let needs: NeedRow[];
let check: CheckAnswer;
const calls = (cmd: ReviewCall["cmd"]) => vi.mocked(bridge.review).mock.calls.map(([c]) => c as ReviewCall).filter((c) => c.cmd === cmd);

function answer(call: ReviewCall): unknown {
  switch (call.cmd) {
    case "file":
      return review;
    case "changes":
      return { waiting: changes, decided };
    case "decide":
      return { path: "/notes/docs/plan.md", action: call.action === "accept" ? "accepted" : "rejected", done: call.pieces.filter((p) => p !== "gone").length || (call.pieces.length ? 0 : 2), missing: call.pieces.filter((p) => p === "gone"), left: 0, id: "d-1" };
    case "undo":
      return { path: "/notes/docs/plan.md", action: "rejected" };
    case "needs":
      return needs;
    case "needs-clear":
      needs = call.row === null ? [] : needs.filter((n) => n.id !== call.row);
      return { cleared: 1 };
    case "check":
      return check;
    default:
      return null;
  }
}

let root: Root | undefined;
async function draw(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root!.render(element));
  return box;
}
const button = (box: ParentNode, name: string): HTMLButtonElement => {
  const found = [...box.querySelectorAll("button")].find((b) => b.textContent!.trim() === name || b.getAttribute("aria-label") === name);
  if (!found) throw new Error(`No button ${name} in: ${(box as HTMLElement).textContent}`);
  return found;
};
const click = (el: HTMLElement) => act(async () => el.click());
const notice = () => JSON.stringify(useWindow.getState());

beforeAll(() => setHost(createHost("0.1.3", true)));

beforeEach(() => {
  review = { notes: [], requests: [], changes: null };
  changes = null;
  decided = [];
  needs = [];
  check = { project: "Notes", documents: 3, diagrams: 1, problemCount: 0, problems: [], skipped: [] };
  bridge.review = vi.fn(async (call: ReviewCall) => answer(call)) as unknown as typeof bridge.review;
  bridge.saveSession = vi.fn(async () => undefined);
  bridge.groups = vi.fn(async () => null) as typeof bridge.groups;
  useSettings.setState({ settings: DEFAULT_SETTINGS });
  useWindow.setState({ project, overlay: null });
  useSplit.setState({ split: null, cramped: false });
  useReview.setState({ files: {}, rev: 0 });
  useNeeds.setState({ count: 0, rows: null, looking: false });
  useCheck.setState({ scope: null, running: false, answer: null, error: null });
  applySnapshots([{ folder: { id: "f1", path: "/notes", label: "notes", source: { kind: "local" } }, missing: false, files: [{ ...PLAN, name: "plan.md", size: 10, mtimeMs: 1 }] }], { all: true });
  useLibrary.setState({ openTabs: [ID], activeFileId: ID });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("the bar above a document", () => {
  it("is not there while nothing is asked and nothing changed", async () => {
    const box = await draw(createElement(ReviewBar, { fileId: ID }));
    expect(box.querySelector("[data-review-bar]")).toBeNull();
  });

  it("appears when an agent asks, and Done sends the answer", async () => {
    const box = await draw(createElement(ReviewBar, { fileId: ID }));
    review = { ...review, requests: [request] };
    await act(async () => reviewChanged());
    expect(box.querySelector('[data-review-request="r-1"]')!.textContent).toContain("Is the order right?");
    const input = box.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, " Good to go ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await click(button(box, "Done"));
    expect(calls("done")).toEqual([{ cmd: "done", id: "r-1", answer: "Good to go" }]);
  });

  it("tells how many changes wait; Accept all marks them seen, Show opens their tab", async () => {
    review = { ...review, changes: { kind: "changed", count: 2 } };
    const box = await draw(createElement(ReviewBar, { fileId: ID }));
    expect(box.querySelector("[data-review-changes]")!.textContent).toContain("2 changes made outside Filemark");
    await click(button(box, "Accept all"));
    expect(calls("decide")).toEqual([{ cmd: "decide", file: PLAN, action: "accept", pieces: [] }]);
    await click(button(box, "Show"));
    await vi.waitFor(() => expect(useLibrary.getState().activeFileId).toBe(changesTabId(ID)));
  });
});

describe("the changes tab", () => {
  const waiting = (): FileChanges => ({
    path: "/notes/docs/plan.md", file: PLAN, project: "Notes", kind: "changed", at: AT, together: null, why: null, decided: [],
    pieces: [piece("one", 3, ["Water weekly"], ["Water daily"]), piece("gone", 9, [], ["New line"])],
  });

  it("shows each piece with old and new text; one is accepted, one rejected", async () => {
    changes = waiting();
    const box = await draw(createElement(ChangesTab, { id: changesTabId(ID) }));
    const one = box.querySelector<HTMLElement>('[data-change="one"]')!;
    expect(one.textContent).toContain("Water weekly");
    expect(one.textContent).toContain("Water daily");
    expect([...one.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["weekly", "daily"]);
    await click(button(one, "Reject"));
    await click(button(one, "Accept"));
    expect(calls("decide")).toEqual([
      { cmd: "decide", file: PLAN, action: "reject", pieces: ["one"] },
      { cmd: "decide", file: PLAN, action: "accept", pieces: ["one"] },
    ]);
  });

  it("says so when a piece is not there any more", async () => {
    changes = waiting();
    const box = await draw(createElement(ChangesTab, { id: changesTabId(ID) }));
    await click(button(box.querySelector('[data-change="gone"]')!, "Reject"));
    expect(notice()).toContain("the file changed again. Nothing newer was touched.");
  });

  it("can't reject without the earlier text, but still accept", async () => {
    changes = { ...waiting(), pieces: null, why: "The file is too large to keep its earlier text.", };
    const box = await draw(createElement(ChangesTab, { id: changesTabId(ID) }));
    expect(box.textContent).toContain("too large");
    expect(button(box, "Reject all").disabled).toBe(true);
    expect(button(box, "Accept all").disabled).toBe(false);
  });

  it("still shows what was decided, to take it back, when nothing waits any more", async () => {
    decided = [{ id: "d-1", action: "rejected", path: "/notes/docs/plan.md", at: AT, undone: false, canUndo: true, pieces: [{ line: 3, before: ["a"], after: ["b"] }] }];
    const box = await draw(createElement(ChangesTab, { id: changesTabId(ID) }));
    expect(box.textContent).toContain("No change waits in this file");
    await click(button(box.querySelector("[data-decided]")!, "Undo"));
    expect(calls("undo")).toEqual([{ cmd: "undo", id: "d-1" }]);
  });

  it("counts as reading the file: putting text back leaves no unread dot", async () => {
    bridge.storageGet = vi.fn(async () => ({ since: 0, read: { [ID]: 1 } }));
    const newer = () => applySnapshots([{ folder: { id: "f1", path: "/notes", label: "notes", source: { kind: "local" } }, missing: false, files: [{ ...PLAN, name: "plan.md", size: 10, mtimeMs: Date.now() }] }], { all: true });
    await watchUnread();
    useLibrary.setState({ openTabs: [ID, pageTabId("needs")], activeFileId: pageTabId("needs") });
    newer();
    expect([...useUnread.getState().ids]).toEqual([ID]);
    useLibrary.setState({ openTabs: [ID, changesTabId(ID)], activeFileId: changesTabId(ID) });
    expect([...useUnread.getState().ids]).toEqual([]);
  });
});

describe("Needs you", () => {
  const row = (id: string, kind: NeedRow["kind"], reason: string): NeedRow => ({ id, short: "c-0000000a", projectId: "p2", project: "Garden", kind, reason, at: AT, review: null, files: [{ path: "/garden/plan.md", file: PLAN }], count: 1 });

  it("is only a number, and no button at all when nothing waits", async () => {
    const box = await draw(createElement(NeedsButton));
    expect(box.querySelector("[data-needs-button]")).toBeNull();
    needs = [row("r-1", "review", "Review: order?"), row("changed:x", "changed", "Changed")];
    await act(() => countNeeds());
    expect(box.querySelector("[data-needs-button]")!.textContent).toBe("2");
    await act(async () => needsChanged(0));
    expect(box.querySelector("[data-needs-button]")).toBeNull();
  });

  it("lists the reason, project and age; a click opens it, clear takes one or all out", async () => {
    needs = [row("r-1", "review", "Review: order?"), row("changed:x", "changed", "Changed"), row("changed:y", "changed", "Changed")];
    const box = await draw(createElement(NeedsPage));
    const first = box.querySelector<HTMLElement>('[data-need="r-1"]')!;
    expect(first.textContent).toMatch(/plan\.md.*Review: order\?.*Garden.*(now|min)/);
    await click(first.querySelector("button")!);
    expect(calls("needs-open")).toEqual([{ cmd: "needs-open", row: "r-1", file: PLAN }]);
    await click(button(first, "Clear plan.md"));
    expect([...box.querySelectorAll("[data-need]")].map((n) => n.getAttribute("data-need"))).toEqual(["changed:x", "changed:y"]);
    await click(button(box, "Clear all"));
    expect(box.textContent).toContain("Nothing needs you.");
  });

  it("opens as a tab from the palette", async () => {
    runCommand(commandById("needs-you")!);
    await vi.waitFor(() => expect(useLibrary.getState().activeFileId).toBe(pageTabId("needs")));
  });
});

describe("the document check", () => {
  it("runs from the palette for the project or one file, and lists problems by file", async () => {
    check = { ...check, problemCount: 1, problems: [{ path: "/notes/docs/plan.md", file: PLAN, line: 12, rule: "link", message: "The link gone.md leads to nothing: /notes/docs/gone.md" }] };
    const box = await draw(createElement(CheckPage));
    await act(async () => runCommand(commandById("check-documents")!));
    expect(calls("check")).toEqual([{ cmd: "check", file: null }]);
    expect(box.querySelector(`[data-check-file="${ID}"]`)!.textContent).toMatch(/docs\/plan\.md.*12.*Link.*leads to nothing: docs\/gone\.md/);
    expect(box.textContent).toContain("1 problem in 3 documents");
    useLibrary.setState({ activeFileId: ID });
    await act(async () => runCommand(commandById("check-document")!));
    expect(calls("check").at(-1)).toEqual({ cmd: "check", file: PLAN });
  });
});

describe("the palette", () => {
  it("offers accept, reject and finish only when there is something", async () => {
    const offered = (id: string) => commandById(id)!.when?.() ?? true;
    await draw(createElement(ReviewBar, { fileId: ID }));
    expect([offered("finish-review"), offered("accept-changes"), offered("reject-changes")]).toEqual([false, false, false]);
    review = { ...review, requests: [request], changes: { kind: "changed", count: 1 } };
    await act(async () => reviewChanged());
    expect([offered("finish-review"), offered("accept-changes"), offered("reject-changes")]).toEqual([true, true, true]);
    await act(async () => runCommand(commandById("reject-changes")!));
    expect(calls("decide")).toEqual([{ cmd: "decide", file: PLAN, action: "reject", pieces: [] }]);
  });
});

describe("notes", () => {
  it("are sent without replies or the resolved mark, which the main process keeps", async () => {
    review = { ...review, notes: [{ id: "n-1", quote: "q", heading: "h", line: "3", anchorIndex: 0, text: "t", at: 1, replies: [{ text: "Moved", at: 2 }], resolved: true }] };
    const notes = await notesStore.load(ID);
    expect(notes).toMatchObject([{ id: "n-1", replies: [{ text: "Moved" }], resolved: true }]);
    await notesStore.save(ID, notes);
    expect(calls("notes-save")).toEqual([{ cmd: "notes-save", file: PLAN, notes: [{ id: "n-1", quote: "q", heading: "h", line: "3", anchorIndex: 0, text: "t" }] }]);
    expect(notesStore.newId()).toMatch(/^n-[0-9a-f]{6}$/);
  });
});

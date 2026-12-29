import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { useLibrary, viewOfFile } from "@/app/store";
import { fileId, type FileAddress, type FileEntry, type FolderSnapshot, type ViewMode } from "../../src/shared/contract";
import { bridge } from "../../src/renderer/src/bridge";
import { applySnapshots, savedScroll } from "../../src/renderer/src/library";
import { useGroups } from "../../src/renderer/src/groupState";
import { closeOtherSide, closeSide, fillOtherViews, focusSide, hiddenSide, keepPanesFilled, moveTab, moveToOtherSide, otherShownId, setRoom, setTogether, takeSplit, useSplit, viewOf } from "../../src/renderer/src/split";

const f = (relPath: string, folderId = "f1"): FileAddress => ({ folderId, relPath });
const entry = (a: FileAddress): FileEntry => ({ ...a, name: a.relPath, size: 10, mtimeMs: 1 });
const snapshot = (folderId: string, files: FileAddress[]): FolderSnapshot => ({
  folder: { id: folderId, path: `/notes/${folderId}`, label: folderId, source: { kind: "local" } },
  missing: false,
  files: files.map(entry),
});

/** Doc on the active side, Long only on the other side. */
function twoSides(other: FileAddress[] = [f("Long.md")]): void {
  applySnapshots([snapshot("f1", [f("Doc.md"), f("Long.md")]), snapshot("f2", [f("Far.md", "f2")])], { all: true });
  useLibrary.setState({ openTabs: [fileId(f("Doc.md"))], activeFileId: fileId(f("Doc.md")), fileRevs: {} });
  useSplit.setState({ split: { side: "left", ratio: 0.5, other: { tabs: other, active: other[0]!, pinned: [], preview: null, scroll: {} } } });
}

beforeEach(() => {
  bridge.saveSession = vi.fn(async () => undefined);
  useSplit.setState({ split: null, cramped: false });
});

describe("the side that is not active", () => {
  it("reloads a file shown only there when it changes", () => {
    twoSides();
    applySnapshots([snapshot("f1", [f("Doc.md"), f("Long.md")])], { all: false, changes: [{ ...f("Long.md"), type: "changed" }] });
    expect(useLibrary.getState().fileRevs[fileId(f("Long.md"))]).toBe(1);
  });

  it("keeps a file deleted while shown there, as missing, like the active side", () => {
    twoSides();
    applySnapshots([snapshot("f1", [f("Doc.md")])], { all: false, changes: [{ ...f("Long.md"), type: "removed" }] });
    expect(useLibrary.getState().files[fileId(f("Long.md"))]?.missing).toBe(true);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Long.md")]);
  });

  it("loses the tabs of a folder that left the project, and closes when none are left", () => {
    twoSides([f("Far.md", "f2"), f("Long.md")]);
    applySnapshots([snapshot("f1", [f("Doc.md"), f("Long.md")])], { all: true });
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Long.md")]);
    twoSides([f("Far.md", "f2")]);
    applySnapshots([snapshot("f1", [f("Doc.md"), f("Long.md")])], { all: true });
    expect(useSplit.getState().split).toBeNull();
  });

  it("names the file it shows, which counts as being read", () => {
    twoSides();
    expect(otherShownId()).toBe(fileId(f("Long.md")));
    useSplit.setState({ split: null });
    expect(otherShownId()).toBeNull();
  });
});

describe("moving a tab to the other side", () => {
  it("keeps a pinned tab pinned, with the pinned tabs at the left over there", async () => {
    twoSides([f("Long.md"), f("Far.md", "f2")]);
    useSplit.setState((s) => ({ split: { ...s.split!, other: { ...s.split!.other, pinned: [f("Far.md", "f2")] } } }));
    useGroups.setState({ pinned: [fileId(f("Doc.md"))], preview: null });
    useLibrary.setState({ openTabs: [fileId(f("Doc.md")), fileId(f("Long.md"))] });
    await moveToOtherSide();
    expect(useSplit.getState().split?.side).toBe("right");
    expect(useLibrary.getState().openTabs).toEqual([fileId(f("Far.md", "f2")), fileId(f("Doc.md")), fileId(f("Long.md"))]);
    expect(useGroups.getState().pinned).toEqual([fileId(f("Far.md", "f2")), fileId(f("Doc.md"))]);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Long.md")]);
  });

  it("makes a preview tab a normal one", async () => {
    twoSides();
    useLibrary.setState({ openTabs: [fileId(f("Doc.md")), fileId(f("Far.md", "f2"))], activeFileId: fileId(f("Far.md", "f2")) });
    useGroups.setState({ pinned: [], preview: fileId(f("Far.md", "f2")) });
    await moveToOtherSide();
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Far.md", "f2")));
    expect(useGroups.getState().preview).toBeNull();
    expect(useGroups.getState().pinned).toEqual([]);
  });
});

describe("dragging a tab to the other side", () => {
  it("lands at the drop place there, pinned when it was pinned, and that side becomes active", () => {
    twoSides([f("Long.md"), f("Far.md", "f2")]);
    useLibrary.setState({ openTabs: [fileId(f("Doc.md")), fileId(f("Doc2.md"))] });
    applySnapshots([snapshot("f1", [f("Doc.md"), f("Long.md"), f("Doc2.md")]), snapshot("f2", [f("Far.md", "f2")])], { all: true });
    useGroups.setState({ pinned: [], preview: fileId(f("Doc2.md")) });
    moveTab(fileId(f("Doc2.md")), true, { id: fileId(f("Long.md")), after: true });
    expect(useSplit.getState().split?.side).toBe("right");
    expect(useLibrary.getState().openTabs).toEqual([fileId(f("Long.md")), fileId(f("Doc2.md")), fileId(f("Far.md", "f2"))]);
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Doc2.md")));
    // A preview arrives as a normal tab.
    expect(useGroups.getState().preview).toBeNull();
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Doc.md")]);
  });

  it("comes back from the side that is not active, once, with its read place; the side left empty closes", () => {
    twoSides([f("Long.md")]);
    useSplit.setState((s) => ({ split: { ...s.split!, other: { ...s.split!.other, pinned: [f("Long.md")], scroll: { [fileId(f("Long.md"))]: 700 } } } }));
    useGroups.setState({ pinned: [], preview: null });
    moveTab(fileId(f("Long.md")), false);
    expect(useSplit.getState().split).toBeNull();
    expect(useLibrary.getState().openTabs).toEqual([fileId(f("Long.md")), fileId(f("Doc.md"))]);
    expect(useGroups.getState().pinned).toEqual([fileId(f("Long.md"))]);
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Long.md")));
    expect(savedScroll.load(fileId(f("Long.md")))).toBe(700);
  });

  it("is not doubled when that side has it already", () => {
    twoSides([f("Long.md"), f("Doc.md")]);
    useLibrary.setState({ openTabs: [fileId(f("Doc.md")), fileId(f("Long.md"))] });
    useGroups.setState({ pinned: [], preview: null });
    moveTab(fileId(f("Doc.md")), true);
    expect(useLibrary.getState().openTabs).toEqual([fileId(f("Long.md")), fileId(f("Doc.md"))]);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Long.md")]);
  });
});

describe("closing the other side", () => {
  it("moves its tabs to this side: after its own, once each, pinned at the left, a preview as a normal tab", () => {
    twoSides([f("Long.md"), f("Doc.md"), f("Far.md", "f2")]);
    useSplit.setState((s) => ({
      split: { ...s.split!, other: { ...s.split!.other, pinned: [f("Far.md", "f2")], preview: f("Long.md"), scroll: { [fileId(f("Long.md"))]: 900 } } },
    }));
    useGroups.setState({ pinned: [], preview: null });
    closeOtherSide();
    expect(useSplit.getState().split).toBeNull();
    expect(useLibrary.getState().openTabs).toEqual([fileId(f("Far.md", "f2")), fileId(f("Doc.md")), fileId(f("Long.md"))]);
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Doc.md")));
    expect(useGroups.getState().pinned).toEqual([fileId(f("Far.md", "f2"))]);
    expect(useGroups.getState().preview).toBeNull();
    expect(savedScroll.load(fileId(f("Long.md")))).toBe(900);
  });
});

describe("closing a side that cannot be drawn", () => {
  it("closes either side by name; the side left keeps the tabs of both", () => {
    twoSides();
    closeSide("left");
    expect(useSplit.getState().split).toBeNull();
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Long.md")));
    expect(useLibrary.getState().openTabs).toEqual([fileId(f("Long.md")), fileId(f("Doc.md"))]);
    twoSides();
    closeSide("right");
    expect(useSplit.getState().split).toBeNull();
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Doc.md")));
  });
});

describe("a window with no room for two sides", () => {
  it("hides the side that is not active, and shows it again only with room to spare", () => {
    twoSides();
    setRoom(600);
    expect(hiddenSide()).toBeNull();
    setRoom(550);
    expect(hiddenSide()).toBe("right");
    // Right at the limit it stays as it is, so nothing blinks.
    setRoom(570);
    expect(hiddenSide()).toBe("right");
    setRoom(600);
    expect(hiddenSide()).toBeNull();
  });

  // The room is what the sidebar and the search panel leave; these are the
  // widths measured in a 1000 px window with the search panel open (320 px).
  it("shows both sides again when closing the sidebar leaves room", () => {
    twoSides();
    setRoom(423); // sidebar open
    expect(hiddenSide()).toBe("right");
    setRoom(680); // sidebar closed
    expect(hiddenSide()).toBeNull();
    setRoom(480); // an 800 px window, sidebar closed
    expect(hiddenSide()).toBe("right");
  });

  it("keeps the hidden side's tabs, and switching sides shows the other one", () => {
    twoSides();
    setRoom(400);
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Long.md")]);
    focusSide("right");
    expect(hiddenSide()).toBe("left");
    expect(useLibrary.getState().activeFileId).toBe(fileId(f("Long.md")));
    expect(useSplit.getState().split?.other.tabs).toEqual([f("Doc.md")]);
  });
});

describe("a view for each file, on each side", () => {
  const doc = fileId(f("Doc.md"));
  const long = fileId(f("Long.md"));
  const view = (id: string) => viewOfFile(useLibrary.getState(), id);
  const setView = (mode: ViewMode) => useLibrary.getState().setViewMode(mode);
  beforeAll(() => keepPanesFilled());
  beforeEach(() => {
    useLibrary.setState({ fileViews: {} });
    useGroups.setState({ pinned: [], preview: null });
  });

  it("changes the shown file only: the other tab stays as it was", () => {
    twoSides();
    useSplit.setState({ split: null });
    useLibrary.setState({ openTabs: [doc, long] });
    setView("raw");
    useLibrary.setState({ activeFileId: long });
    expect(viewOf("left")).toBe("rendered");
    useLibrary.setState({ activeFileId: doc });
    expect(viewOf("left")).toBe("raw");
  });

  it("shows the same file in another view on each side, and swaps with the side", () => {
    twoSides([f("Doc.md")]);
    fillOtherViews();
    setView("raw");
    expect([viewOf("left"), viewOf("right")]).toEqual(["raw", "rendered"]);
    focusSide("right");
    expect(view(doc)).toBe("rendered");
    expect([viewOf("left"), viewOf("right")]).toEqual(["raw", "rendered"]);
    setView("github");
    focusSide("left");
    expect([viewOf("left"), viewOf("right")]).toEqual(["raw", "github"]);
    expect(view(doc)).toBe("raw");
  });

  it("a session without views for the other side takes the files' own, and then keeps them", () => {
    useLibrary.setState({ hydrated: true, fileViews: { [doc]: "github" } });
    twoSides();
    takeSplit({ split: { side: "right", ratio: 0.5, other: { tabs: [f("Doc.md")], active: f("Doc.md"), pinned: [], preview: null, scroll: {} } } });
    expect(viewOf("left")).toBe("github");
    setView("raw");
    expect(viewOf("left")).toBe("github");
  });

  it("a moved tab takes its view along, both ways", () => {
    twoSides([f("Doc.md"), f("Long.md")]);
    useLibrary.setState({ openTabs: [doc, long] });
    fillOtherViews();
    setView("raw");
    moveTab(doc, true);
    expect(useSplit.getState().split?.side).toBe("right");
    expect(viewOf("right")).toBe("raw");
    // Now back, from the side that is not active.
    focusSide("left");
    useLibrary.getState().setFileViews({ [doc]: "github" });
    moveTab(doc, false);
    expect(useLibrary.getState().activeFileId).toBe(doc);
    expect(viewOf("left")).toBe("raw");
  });

  it("closing the other side keeps this side's view of a file both have, and takes the views of the tabs that join", () => {
    twoSides([f("Doc.md"), f("Long.md")]);
    useSplit.setState((s) => ({ split: { ...s.split!, other: { ...s.split!.other, views: { [doc]: "github", [long]: "raw" } } } }));
    closeOtherSide();
    expect([view(doc), view(long)]).toEqual(["rendered", "raw"]);
  });

  it("keeps the views of the side that stays when the active one closes", () => {
    twoSides([f("Doc.md")]);
    fillOtherViews();
    setView("raw");
    focusSide("right");
    setView("github");
    // Its last tab closes: the left side stays, raw as it was.
    useLibrary.setState({ openTabs: [], activeFileId: null });
    expect(useSplit.getState().split).toBeNull();
    expect(viewOf("left")).toBe("raw");
  });
});

describe("scrolling together", () => {
  it("is off until turned on, and is kept with the sides", () => {
    twoSides();
    expect(useSplit.getState().split?.together).toBeUndefined();
    setTogether(true);
    expect(useSplit.getState().split?.together).toBe(true);
    expect(bridge.saveSession).toHaveBeenCalled();
    closeOtherSide();
    setTogether(true);
    expect(useSplit.getState().split).toBeNull();
  });
});

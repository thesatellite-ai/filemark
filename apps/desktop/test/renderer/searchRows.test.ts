import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibrary } from "@/app/store";
import { PLAIN } from "../../src/shared/textMatch";
import type { FileResult } from "../../src/shared/requests/find";
import { PANEL_WIDTH, setPanelWidth, stepResult, toggleFoldAll, toggleTree, useSearchPanel } from "../../src/renderer/src/find/panel";
import { resultRows } from "../../src/renderer/src/find/resultRows";

const source = readFileSync(join(__dirname, "../../src/renderer/src/find/SearchPanel.tsx"), "utf8");

it("every search result row shares one set of margins, clear of the scrollbar", () => {
  expect(/const ROW = "([^"]*)"/.exec(source)?.[1]?.split(" ")).toContain("pr-3");
  expect(source.match(/className=\{cn\(ROW,/g)).toHaveLength(4);
  expect(source.match(/absolute inset-x-0/g)).toHaveLength(1);
});

const result = (path: string, hits = 1, project?: FileResult["project"]): [string, FileResult] => [
  `${project?.id ?? ""}${path}`,
  { file: { folderId: "f1", relPath: path }, path, ...(project && { project }), lines: Array.from({ length: hits }, (_, i) => ({ line: i + 1, count: 2, text: "draft", spans: [[0, 5]] })) } as FileResult,
];

const results = new Map([result("z.md"), result("docs/plans/10.md"), result("docs/plans/2.md", 2), result("docs/a.md"), result("only/one/deep.md")]);
const drawn = (): string[] => {
  const s = useSearchPanel.getState();
  return resultRows(s.results, s).map((r) => (r.kind === "line" ? `${"  ".repeat(r.depth)}:${r.hit.line}` : r.kind === "project" ? `# ${r.name}` : `${"  ".repeat(r.depth)}${r.kind === "folder" ? `${r.name}/` : r.result.path.split("/").pop()} ${r.count}`));
};

describe("the results as a list or a tree", () => {
  beforeEach(() => useSearchPanel.setState({ open: true, tree: false, results, collapsed: new Set(), selected: null, full: new Set() }));

  it("a tree has folders first, each by name, with their counts; a folder with one folder shares its row", () => {
    toggleTree();
    expect(drawn()).toEqual(["docs/ 8", "  plans/ 6", "    2.md 4", "    :1", "    :2", "    10.md 2", "    :1", "  a.md 2", "  :1", "only/one/ 2", "  deep.md 2", "  :1", "z.md 2", ":1"]);
    toggleTree();
    expect(drawn().filter((r) => !r.startsWith(":"))).toEqual(["z.md 2", "10.md 2", "2.md 4", "a.md 2", "deep.md 2"]);
  });

  it("the same folder in two projects stays two folders", () => {
    const [here, there] = [{ id: "p1", name: "Notes", here: true }, { id: "p2", name: "Site", here: false }];
    useSearchPanel.setState({ results: new Map([result("docs/a.md", 1, here), result("docs/a.md", 1, there)]), tree: true, collapsed: new Set(["folder:p2\ndocs"]) });
    expect(drawn()).toEqual(["# Notes", "docs/ 2", "  a.md 2", "  :1", "# Site", "docs/ 2"]);
  });

  it("fold all folds the folders too, a second time unfolds, and changing the view keeps it", () => {
    toggleFoldAll();
    expect(drawn()).toHaveLength(5);
    toggleTree();
    expect(drawn()).toEqual(["docs/ 8", "only/one/ 2", "z.md 2"]);
    toggleFoldAll();
    expect(drawn()).toHaveLength(14);
  });

  it("the next result follows the order shown and unfolds what it is in", () => {
    useLibrary.setState({ openLocation: vi.fn(async () => undefined) });
    useSearchPanel.setState({ searched: { query: "draft", options: PLAIN, include: "", exclude: "" } });
    toggleTree();
    toggleFoldAll();
    stepResult(1);
    expect(useSearchPanel.getState().selected).toEqual({ file: "docs/plans/2.md", line: 0 });
    expect(drawn()).toEqual(["docs/ 8", "  plans/ 6", "    2.md 4", "    :1", "    :2", "    10.md 2", "  a.md 2", "only/one/ 2", "z.md 2"]);
  });
});

it("the panel's width stays within its limits", () => {
  const width = (px: number) => (setPanelWidth(px), useSearchPanel.getState().width);
  expect([width(450.4), width(10), width(5000), width(NaN)]).toEqual([450, PANEL_WIDTH.min, PANEL_WIDTH.max, PANEL_WIDTH.default]);
});

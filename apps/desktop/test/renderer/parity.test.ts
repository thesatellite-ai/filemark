import { beforeEach, describe, expect, it, vi } from "vitest";
import { KEYS, useLibrary } from "@/app/store";
import { RECENT_KEY, VIEWS_KEY } from "../../src/shared/shelfKeys";
import type { Project } from "../../src/shared/contract";
import type { EditCall, EditCallAnswer } from "../../src/shared/requests/edit";
import type { CoreWindowRequest, EntryChoices, PaletteEntry, RunResult } from "../../src/shared/requests/core";
import { allCommands } from "../../src/renderer/src/commands";
import { coreRequests } from "../../src/renderer/src/requests/core";
import { RequestError } from "../../src/renderer/src/requests/handlers";
import { useGroups } from "../../src/renderer/src/groupState";
import { useWindow } from "../../src/renderer/src/windowState";

const project: Project = { id: "p1", name: "Field notes", folders: [], addedAt: 0, lastOpenedAt: null };
const other: Project = { id: "p2", name: "Garden", folders: [], addedAt: 0, lastOpenedAt: null };

/** The disk layer as the palette's pages use it: apps a file opens with. A
 *  page that asks anything else fails the test, so a new one gets an answer here. */
const EDIT_ANSWERS: { [K in keyof EditCallAnswer]?: EditCallAnswer[K] } = {
  "open-with-apps": [
    { name: "Writer", path: "/Applications/Writer.app", isDefault: true },
    { name: "Sketch Pad", path: "/Applications/Sketch Pad.app", isDefault: false },
  ],
};
const answerOf = <K extends keyof EditCallAnswer>(cmd: K): EditCallAnswer[K] | undefined => EDIT_ANSWERS[cmd];
async function edit<C extends EditCall>(call: C): Promise<EditCallAnswer[C["cmd"]]> {
  const answer = answerOf<C["cmd"]>(call.cmd);
  if (answer === undefined) throw new Error(`The fake disk layer has no answer for ${call.cmd}`);
  return answer;
}

// Pages that list projects ask the main process for them.
Object.assign(window.filemarkDesktop, { listProjects: vi.fn(async () => [project, other]), edit: vi.fn(edit) });

const folder = (id: string, name: string) => ({ id, name, handleId: id, addedAt: 0, rootPath: `/tmp/${name}`, kind: "drop" as const });
const file = (id: string, folderId: string, path: string) => ({ id, name: path.split("/").at(-1)!, ext: "md", path, folderId, size: 10, content: "# Plan\n\n## Build\n" });
const group = (id: string, name: string) => ({ id, name, locked: false, tabs: [], active: null, scroll: {}, pinned: [], preview: null });

/** A window with two folders, four files, two tabs, two groups and a shown heading, so
 *  that every entry has something to work on. */
function fullWindow(): void {
  useWindow.setState({ project, overlay: null, notice: null });
  useLibrary.setState({
    folders: { f1: folder("f1", "notes"), f2: folder("f2", "site") },
    files: { a: file("a", "f1", "plan.md"), b: file("b", "f1", "garden/beds.md"), c: file("c", "f2", "index.md"), d: file("d", "f2", "about.md") },
    openTabs: ["a", "b"],
    activeFileId: "a",
    recentIds: ["a"],
  });
  useGroups.setState({ groups: [group("default", "Default"), group("g2", "Review")], current: "g2" });
  document.body.innerHTML = '<main><div data-fv-viewer-scroll><div class="fv-mdx-body"><h1>Plan</h1><h2>Build</h2></div></div></main>';
}

/** Asks as the main process does; T is what that question answers. */
const ask = async <T>(request: CoreWindowRequest): Promise<T> => (await (coreRequests[request.ask] as (r: CoreWindowRequest) => unknown)(request)) as T;

beforeEach(fullWindow);

describe("every palette entry can be used from the command line", () => {
  it("commands lists each entry once, with what run needs", async () => {
    const listed = await ask<PaletteEntry[]>({ ask: "commands" });
    expect(listed.map((e) => e.id)).toEqual(allCommands().map((c) => c.id));
    for (const e of listed) expect(e.wantsValue, e.id).toBe(allCommands().find((c) => c.id === e.id)!.page !== undefined);
  });

  it("each page can be answered, down to its last page", async () => {
    const pages = allCommands().filter((c) => c.page);
    // The window above makes every page usable, so none is skipped.
    expect(pages.filter((c) => c.when?.() === false).map((c) => c.id)).toEqual([]);
    for (const command of pages) {
      let values: string[] = [];
      // Follows the first choice until a choice runs something.
      for (let depth = 0; depth < 4; depth++) {
        const choices = await ask<EntryChoices>({ ask: "choices", id: command.id, values });
        if (choices.kind === "none") break;
        if (choices.kind === "text") break;
        expect(choices.choices.length, `${command.id} ${values.join(" ")}`).toBeGreaterThan(0);
        values = [...values, choices.choices[0]!.value];
      }
    }
  });

  it("each entry without a page runs something", () => {
    for (const command of allCommands()) if (!command.page) expect(command.run, command.id).toBeTypeOf("function");
  });

  it("an entry that asks first does nothing without --yes, and says so", async () => {
    const removeFolder = vi.fn();
    useLibrary.setState({ removeFolder });
    const run = ask<RunResult>({ ask: "run", id: "remove-folder", values: ["site"], confirmed: false });
    await expect(run).rejects.toThrow(/asks first in the app.*Add --yes/s);
    expect(removeFolder).not.toHaveBeenCalled();
  });

  it("a page left unanswered, or a wrong choice, is an error", async () => {
    await expect(ask({ ask: "run", id: "go-to-file", values: [], confirmed: false })).rejects.toThrow(/needs a choice/);
    await expect(ask({ ask: "run", id: "go-to-file", values: ["nothing-like-it"], confirmed: false })).rejects.toBeInstanceOf(RequestError);
  });

  it("a page answered by value runs the entry", async () => {
    const result = await ask<RunResult>({ ask: "run", id: "go-to-tab", values: ["beds.md"], confirmed: false });
    expect(result.id).toBe("go-to-tab");
    expect(useLibrary.getState().activeFileId).toBe("b");
  });

  it("an entry that can't be used now says so", async () => {
    useLibrary.setState({ activeFileId: null, openTabs: [] });
    await expect(ask({ ask: "run", id: "copy-path", values: [], confirmed: false })).rejects.toThrow(/can't be used now/);
  });
});

it("the recent list is kept under the key the window uses", () => {
  expect(RECENT_KEY).toBe(KEYS.recent);
  expect(VIEWS_KEY).toBe(KEYS.views);
});

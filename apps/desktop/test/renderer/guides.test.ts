import { ThemeProvider } from "@filemark/core";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setHost } from "@/app/host";
import { useLibrary } from "@/app/store";
import { allCommands } from "../../src/cli/commands";
import { commandData } from "../../src/cli/help";
import { FEATURES } from "../../src/shared/features";
import { GUIDES } from "../../src/shared/guides";
import { appViewName, appViewOfId, guideTabId, isAppTabId } from "../../src/shared/pages";
import { bridge } from "../../src/renderer/src/bridge";
import { HelpPage } from "../../src/renderer/src/HelpPage";
import { createHost } from "../../src/renderer/src/host";
import { pageParts, StartPage } from "../../src/renderer/src/pages";
import { coreRequests } from "../../src/renderer/src/requests/core";
import { useSplit } from "../../src/renderer/src/split";
import { useWindow } from "../../src/renderer/src/windowState";
import type { Project } from "../../src/shared/contract";

// The guides under Help: found, opened as tabs of their own, and their links
// followed. And the window's part of the commands for sides and folders.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const scrolled: string[] = [];
Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
  scrolled.push(this.id);
});
Element.prototype.scrollTo = vi.fn();
globalThis.CSS ??= { escape: (text: string) => text } as typeof CSS;
for (const name of ["ResizeObserver", "IntersectionObserver"] as const) {
  globalThis[name] ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): [] {
      return [];
    }
  } as never;
}

const project: Project = { id: "p1", name: "Notes", folders: [], addedAt: 0, lastOpenedAt: null };
let root: Root | undefined;
async function draw(element: ReturnType<typeof createElement>): Promise<HTMLElement> {
  const box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
  await act(async () => root!.render(createElement(ThemeProvider, { value: useLibrary.getState().theme, onChange: () => {}, children: element })));
  return box;
}

beforeEach(() => {
  Object.assign(window.filemarkDesktop, { commandHelp: vi.fn(async () => allCommands.map(commandData)), dataFolder: vi.fn(async () => "/data"), openExternal: vi.fn(async () => undefined) });
  bridge.saveSession = vi.fn(async () => undefined);
  setHost(createHost("0.1.3", true));
  useWindow.setState({ project, overlay: null });
  useSplit.setState({ split: null, cramped: false });
  useLibrary.setState({ openTabs: [], activeFileId: null });
  scrolled.length = 0;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});

describe("the guides under Help", () => {
  it("are listed on top, and found with the part that fits", async () => {
    const box = await draw(createElement(HelpPage));
    const links = (): string[] => [...box.querySelectorAll<HTMLElement>('[data-topic="guides"] [data-guide-link]')].map((b) => b.dataset.guideLink!);
    expect(links()).toEqual(GUIDES.map((g) => g.name));
    const input = box.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "broken links");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(links()).toContain("links#find-broken-links");
  });

  it("open from the button of every feature", async () => {
    const box = await draw(createElement(HelpPage));
    const places = [...box.querySelectorAll<HTMLElement>('[data-topic="features"] [data-guide-link]')].map((b) => b.dataset.guideLink);
    expect(places.sort()).toEqual(FEATURES.map((f) => f.guide).sort());
    await act(async () => box.querySelector<HTMLElement>('[data-topic="features"] [data-guide-link="tabs-groups-and-sides#lock-a-group"]')!.click());
    await vi.waitFor(() => expect(useLibrary.getState().openTabs).toEqual([guideTabId("tabs-groups-and-sides")]));
  });

  it("are tabs with a name, each once, drawn and at the heading asked for", async () => {
    const id = guideTabId("github");
    expect([isAppTabId(id), appViewOfId(id), appViewName(id)]).toEqual([true, { kind: "guide", guide: "github" }, "Folders from GitHub"]);
    await coreRequests.show({ ask: "show", page: "help", part: "github#keep-it-up-to-date" });
    await vi.waitFor(() => expect(useLibrary.getState().activeFileId).toBe(id));
    const box = await draw(createElement(pageParts.View, { id, active: true }));
    await vi.waitFor(() => expect(box.querySelector("h2#keep-it-up-to-date")?.textContent).toContain("Keep it up to date"));
    await vi.waitFor(() => expect(scrolled).toContain("keep-it-up-to-date"));
    // Every heading the lists point to is in the page.
    for (const s of GUIDES.find((g) => g.name === "github")!.sections) expect(box.querySelector(`#${s.slug}`), s.slug).not.toBeNull();
    await coreRequests.show({ ask: "show", page: "help", part: "github" });
    expect(useLibrary.getState().openTabs).toEqual([id]);
  });

  it("say which guides and headings there are when the name is wrong", () => {
    expect(() => coreRequests.show({ ask: "show", page: "help", part: "githib" })).toThrow(/Did you mean "github"\?/);
    expect(() => coreRequests.show({ ask: "show", page: "help", part: "github#nope" })).toThrow(/no heading "nope"/);
  });

  it("follow links to other guides, and open the rest on the web", async () => {
    const box = await draw(createElement(pageParts.View, { id: guideTabId("tasks-notes-and-revisions"), active: true }));
    const link = (part: string) => [...box.querySelectorAll<HTMLElement>("a[href]")].find((a) => a.getAttribute("href")!.includes(part));
    await vi.waitFor(() => expect(link("see-what-changed")).toBeDefined());
    await act(async () => link("see-what-changed")!.click());
    await vi.waitFor(() => expect(useLibrary.getState().activeFileId).toBe(guideTabId("work-with-agents")));
  });

  it("open in the window without a project", async () => {
    useWindow.setState({ project: null });
    const box = await draw(createElement(StartPage, null, createElement("p")));
    await act(async () => useWindow.getState().show({ kind: "guide", name: "getting-started" }));
    expect(box.querySelector("[data-guide=getting-started]")).not.toBeNull();
    expect(useLibrary.getState().openTabs).toEqual([]);
  });
});

describe("the window's part of the new commands", () => {
  it("side share sets how much the left side takes, within what both sides need", async () => {
    const share = (percent: number) => coreRequests.side({ ask: "side", action: { kind: "share", percent } });
    await expect(share(60)).rejects.toThrow(/one side/);
    useSplit.setState({ split: { side: "right", ratio: 0.5, other: { tabs: [], active: null, pinned: [], preview: null, scroll: {} } } });
    await share(60);
    expect(useSplit.getState().split!.ratio).toBeCloseTo(0.6);
    await expect(share(95)).rejects.toThrow(/percent, not 95/);
  });

  it("folder expand opens a folder with those around it, collapse closes only it", async () => {
    const expand = (dir: string, open: boolean) => coreRequests["folder.expand"]({ ask: "folder.expand", folderId: "f1", dir, open });
    useLibrary.setState({ sidebarSections: { "folder:f1": false }, sidebarTreeCollapsed: { docs: true, "docs/deep": true, other: true } });
    await expand("docs/deep", true);
    expect(useLibrary.getState().sidebarSections["folder:f1"]).toBe(true);
    expect(useLibrary.getState().sidebarTreeCollapsed).toEqual({ docs: false, "docs/deep": false, other: true });
    await expand("docs/deep", false);
    expect(useLibrary.getState().sidebarTreeCollapsed).toEqual({ docs: false, "docs/deep": true, other: true });
  });
});

import { act, createElement, Fragment, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getHost, setHost } from "@/app/host";
import { DEFAULT_SETTINGS, useSettings } from "@/app/settings";
import { DropZone } from "@/app/shell/DropZone";
import { removeFolderAfterAsking, Sidebar } from "@/app/shell/Sidebar";
import { useLibrary } from "@/app/store";
import { OptionsPanel } from "@/options/OptionsApp";
import type { FolderSnapshot, Project, ProjectFolder } from "../../src/shared/contract";
import type { GithubCall, GithubFolderInfo, GithubJob } from "../../src/shared/requests/github";
import { readGithubLink } from "../../src/shared/githubLink";
import { bridge } from "../../src/renderer/src/bridge";
import { commandById, runCommand } from "../../src/renderer/src/commands";
import { GithubJobs } from "../../src/renderer/src/github/GithubJobs";
import { listenForPastedLinks, takeLink } from "../../src/renderer/src/github/links";
import { useGithub } from "../../src/renderer/src/github/state";
import { createHost } from "../../src/renderer/src/host";
import { applySnapshots } from "../../src/renderer/src/library";
import { assetsFor } from "../../src/renderer/src/links";
import { Overlays } from "../../src/renderer/src/Overlays";
import { removeProject } from "../../src/renderer/src/projects";
import { useWindow } from "../../src/renderer/src/windowState";

// Folders from GitHub in a window: the box, the cards, the line in the sidebar,
// the settings, and links pasted or dropped. The main process is a stub.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.scrollIntoView = vi.fn();
Element.prototype.getAnimations ??= () => [];
globalThis.CSS ??= { escape: (text: string) => text } as typeof CSS;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const LINK = "https://github.com/acme/guides/tree/main/docs";
const folder: ProjectFolder = {
  id: "g1",
  path: "/home/github/github.com/acme/guides/main-1/docs",
  label: "guides/docs",
  source: { kind: "github", host: "github.com", owner: "acme", repo: "guides", ref: "main", refKind: "branch", dir: "docs" },
};
const project: Project = { id: "p1", name: "Reading", folders: [folder], addedAt: 1, lastOpenedAt: 1 };
const info: GithubFolderInfo = {
  folderId: "g1", project: "Reading", repo: "acme/guides", ref: "main", refKind: "branch", dir: "docs", url: LINK, path: folder.path,
  commit: "abc1234", updatedAt: Date.now() - 5 * 60_000, account: "work", problem: null, edits: 0, busy: false,
};
const snapshot: FolderSnapshot = { folder, missing: false, files: [{ folderId: "g1", relPath: "a.md", name: "a.md", size: 3, mtimeMs: 1 }] };

const extensionHost = getHost();
let root: Root | undefined;
let calls: GithubCall[] = [];

beforeEach(() => {
  calls = [];
  bridge.github = vi.fn(async (call: GithubCall) => {
    calls.push(call);
    switch (call.cmd) {
      case "read": {
        const r = readGithubLink(call.link);
        return r.ok ? { ok: true, title: `${r.link.owner}/${r.link.repo}`, what: "A folder" } : r;
      }
      case "accounts":
        return { hosts: [{ host: "github.com", accounts: [{ name: "work", ok: true }, { name: "home", ok: true }] }], chosen: {}, remembered: { garden: "home" }, problem: null };
      case "update":
        return [{ ...info, state: "updated", message: "acme/guides was updated." }];
      case "state":
        return { folders: [info], jobs: [] };
      default:
        return null;
    }
  }) as unknown as typeof bridge.github;
  bridge.saveSession = vi.fn(async () => undefined);
  bridge.createProject = vi.fn(async () => undefined);
  bridge.checkFolders = vi.fn(async (paths: string[]) => ({ folders: paths.map((path) => ({ path, name: "notes" })), existing: null }));
  useSettings.setState({ settings: DEFAULT_SETTINGS, hydrated: true });
  useGithub.setState({ folders: [info], jobs: [] });
  useWindow.setState({ project, overlay: null, notices: [], notice: null });
  applySnapshots([snapshot], { all: true });
  setHost(createHost("0.1.3", true));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  setHost(extensionHost);
  vi.restoreAllMocks();
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function render(...parts: ReactElement[]): Promise<void> {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Fragment, null, ...parts)));
  await flush();
}
async function type(input: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await flush();
}
const button = (text: string): HTMLButtonElement => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text)!;
async function click(el: Element): Promise<void> {
  await act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true })));
  await flush();
}
const submit = () => act(async () => void document.querySelector("form")!.requestSubmit());
const field = (label: string): HTMLInputElement => document.querySelector(`input[aria-label="${label}"]`)!;
const text = (): string => document.body.textContent ?? "";
const dialogs = (): string => document.querySelector("[role=dialog]")?.textContent ?? "";

// ── The box ─────────────────────────────────────────────────────────────

it("the box says what a link is, adds it, and closes", async () => {
  await render(createElement(Overlays));
  await act(async () => void runCommand(commandById("add-from-github")!));
  await flush();
  expect(button("Add").disabled).toBe(true);
  const input = document.querySelector<HTMLInputElement>("[role=dialog] input")!;
  await type(input, "https://example.com/a/b");
  expect(document.querySelector("[role=alert]")!.textContent).toMatch(/not GitHub/);
  expect(button("Add").disabled).toBe(true);
  await type(input, LINK);
  expect(document.querySelector("[data-github-link]")!.textContent).toBe("acme/guides · A folder");
  await submit();
  await flush();
  expect(calls.filter((c) => c.cmd === "add")).toEqual([{ cmd: "add", link: LINK }]);
  expect(useWindow.getState().overlay).toBeNull();
});

it("one account can be chosen, and a refusal stays in the box", async () => {
  await render(createElement(Overlays));
  await act(async () => useWindow.getState().show({ kind: "github", link: LINK }));
  await flush();
  const select = document.querySelector("select")!;
  expect([...select.options].map((o) => o.textContent)).toEqual(["Find the one that works", "home", "work"]);
  await act(async () => {
    select.value = "work";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const works = bridge.github;
  bridge.github = vi.fn(async (call: GithubCall) => {
    if (call.cmd === "add") throw new Error("This folder is already in the project.");
    return works(call);
  }) as unknown as typeof bridge.github;
  await submit();
  await flush();
  expect(bridge.github).toHaveBeenCalledWith({ cmd: "add", link: LINK, account: "work" });
  expect(document.querySelector("[role=alert]")!.textContent).toBe("This folder is already in the project.");
  expect(useWindow.getState().overlay).not.toBeNull();
});

it("New project takes links next to folders, and names itself after the repository", async () => {
  useWindow.setState({ project: null });
  await render(createElement(Overlays));
  await act(async () => useWindow.getState().show({ kind: "new-project", link: LINK }));
  await flush();
  expect(dialogs()).toContain("acme/guides/main/docs");
  expect(document.querySelector<HTMLInputElement>("[role=dialog] input")!.value).toBe("guides");
  // A second link that is only typed counts too; a wrong one stops with its reason.
  await type(field("Link to GitHub"), "https://example.com/x/y");
  await submit();
  await flush();
  expect(bridge.createProject).not.toHaveBeenCalled();
  expect(document.querySelector("[role=alert]")!.textContent).toMatch(/not GitHub/);
  await type(field("Link to GitHub"), "acme/site");
  await submit();
  await flush();
  expect(bridge.createProject).toHaveBeenCalledWith([], undefined, [LINK, "acme/site"]);
});

it("New project without links works as before", async () => {
  await render(createElement(Overlays));
  await act(async () => useWindow.getState().show({ kind: "new-project" }));
  await flush();
  expect(button("Create").disabled).toBe(true);
  await type(document.querySelector<HTMLInputElement>("[role=dialog] input")!, "Notes");
  await submit();
  await flush();
  expect(bridge.createProject).toHaveBeenCalledWith([], "Notes", []);
});

// ── Paste and drop ──────────────────────────────────────────────────────

function pasteOn(target: Element, value: string): Event {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.assign(event, { clipboardData: { getData: () => value } });
  target.dispatchEvent(event);
  return event;
}

it("a pasted link opens the box; other text and fields are left alone", () => {
  listenForPastedLinks();
  const input = document.body.appendChild(document.createElement("input"));
  for (const [target, value] of [[document.body, "just words"], [document.body, "and/or"], [document.body, "https://example.com"], [input, LINK]] as const) {
    expect(pasteOn(target, value).defaultPrevented).toBe(false);
    expect(useWindow.getState()).toMatchObject({ overlay: null, notices: [] });
  }
  expect(pasteOn(document.body, `${LINK}\n`).defaultPrevented).toBe(true);
  expect(useWindow.getState().overlay).toEqual({ kind: "github", link: LINK });
  useWindow.setState({ project: null, overlay: null });
  takeLink(LINK);
  expect(useWindow.getState().overlay).toEqual({ kind: "new-project", link: LINK });
});

it("⌘V in the tree goes on to the window when no row waits to be pasted", async () => {
  await render(createElement(Sidebar));
  const tree = document.querySelector("[data-file-tree]")!;
  const press = new KeyboardEvent("keydown", { key: "v", code: "KeyV", metaKey: true, bubbles: true, cancelable: true });
  await act(async () => void tree.dispatchEvent(press));
  expect(press.defaultPrevented).toBe(false);
});

const cover = (): string | undefined => document.querySelector(".fixed.inset-0")?.textContent ?? undefined;
async function drag(kind: string, target: Element, types: string[], data: Record<string, string> = {}): Promise<Event> {
  const event = new Event(kind, { bubbles: true, cancelable: true });
  Object.assign(event, { dataTransfer: { types, files: [], items: [], getData: (t: string) => data[t] ?? "" } });
  await act(async () => void target.dispatchEvent(event));
  return event;
}

it("a link dropped on the window is taken; one of our own page, or over a text field, is not", async () => {
  await render(createElement(DropZone), createElement("p", { id: "page" }), createElement("textarea", { id: "typing" }));
  const [page, typing] = [document.querySelector("#page")!, document.querySelector("#typing")!];
  const list = { "text/uri-list": `# a comment\r\n${LINK}\r\n` };

  await drag("dragenter", page, ["text/uri-list"]);
  await drag("dragover", page, ["text/uri-list"]);
  expect(cover()).toBe("Drop to add this link from GitHub");
  await drag("dragover", typing, ["text/uri-list"]);
  expect(cover()).toBeUndefined();
  expect((await drag("drop", typing, ["text/uri-list"], list)).defaultPrevented).toBe(false);
  expect(useWindow.getState().overlay).toBeNull();

  await drag("drop", page, ["text/uri-list"], { "text/uri-list": "https://example.com/a/b" });
  expect(useWindow.getState().notice).toMatch(/not GitHub/);
  await drag("drop", page, ["text/uri-list"], list);
  expect(useWindow.getState().overlay).toEqual({ kind: "github", link: LINK });

  useWindow.setState({ overlay: null });
  await drag("dragstart", page, []);
  await drag("dragenter", page, ["text/uri-list"]);
  expect(cover()).toBeUndefined();
  await drag("drop", page, ["text/uri-list"], list);
  expect(useWindow.getState().overlay).toBeNull();
  await drag("dragend", page, []);
  // Files still show their own words.
  await drag("dragenter", page, ["Files"]);
  expect(cover()).toContain("Drop to add to this project");
});

it("the extension's window, which has no GitHub, does not react to a dragged link", async () => {
  setHost(extensionHost);
  await render(createElement(DropZone));
  await drag("dragenter", document.body, ["text/uri-list"]);
  expect(cover()).toBeUndefined();
});

// ── Cards, sidebar, settings ────────────────────────────────────────────

it("cards show how far each link is, with Cancel, then the error with Try again", async () => {
  const job: GithubJob = { id: "j1", title: "acme/guides · docs", step: "Getting the files", percent: 40, error: null };
  useGithub.setState({ jobs: [job] });
  await render(createElement(GithubJobs));
  expect(document.querySelector("[data-github-job]")!.textContent).toBe("acme/guides · docsGetting the files40%Cancel");
  expect(document.querySelector("[role=progressbar]")!.getAttribute("aria-valuenow")).toBe("40");
  await click(button("Cancel"));
  await act(async () => useGithub.setState({ jobs: [{ ...job, error: "No account can see acme/guides." }] }));
  expect(document.querySelector("[role=alert]")!.textContent).toContain("No account can see acme/guides.");
  await click(button("Try again"));
  await click(button("Dismiss"));
  expect(calls).toEqual([{ cmd: "cancel", job: "j1" }, { cmd: "retry", job: "j1" }, { cmd: "cancel", job: "j1" }]);
});

it("the sidebar shows the branch and the last update, what is wrong, and updates", async () => {
  await render(createElement(Sidebar));
  const note = (): HTMLElement => document.querySelector("[data-github-note]")!;
  expect(note().textContent).toBe("main· updated 5m ago");
  for (const [change, words] of [
    [{ busy: true }, "updating…"],
    [{ problem: "You changed a.md.", edits: 1 }, "not updated: you changed files"],
    [{ problem: "GitHub can't be reached." }, "could not update"],
    [{ ref: "v2.0", refKind: "tag" as const }, "updated 5m ago"],
  ] as const) {
    await act(async () => useGithub.setState({ folders: [{ ...info, ...change }] }));
    expect(note().textContent).toContain(words);
  }
  await act(async () => useGithub.setState({ folders: [{ ...info, problem: "GitHub can't be reached." }] }));
  await click(note());
  expect(text()).toContain("GitHub can't be reached.");
  expect(text()).toContain("Reached withwork");
  await click(button("Update now"));
  expect(calls).toContainEqual({ cmd: "update", folderId: "g1" });
  expect(useWindow.getState().notice).toBe("acme/guides was updated.");
});

it("a folder of your own has no such line, and no update in the palette", async () => {
  const own: ProjectFolder = { ...folder, source: { kind: "local" } };
  useWindow.setState({ project: { ...project, folders: [own] } });
  useGithub.setState({ folders: [] });
  await render(createElement(Sidebar));
  expect(document.querySelector("[data-github-note]")).toBeNull();
  expect(commandById("update-from-github")!.when!()).toBe(false);
});

it("removing says what happens to the copy, and where a kept one is", async () => {
  const asked: string[] = [];
  window.confirm = (q) => (asked.push(q ?? ""), true);
  bridge.removeFolder = vi.fn(async () => "Kept in /home/github because you changed a.md.");
  bridge.removeProject = vi.fn(async () => "Kept in /home/github because you changed a.md.");
  removeFolderAfterAsking("g1", "guides/docs");
  await flush();
  expect(asked[0]).toMatch(/copy from GitHub is deleted.*unless you changed/);
  expect(useWindow.getState().notice).toMatch(/^Kept in/);
  await removeProject(project);
  expect(asked[1]).toMatch(/Your own folders are not touched/);
  await removeProject({ ...project, folders: [{ ...folder, source: { kind: "local" } }] });
  expect(asked[2]).toMatch(/files on disk are not touched\.$/);
});

it("Settings › GitHub: automatic updates, accounts per owner, other hosts", async () => {
  const patch = vi.fn(async (delta: object) => useSettings.setState((s) => ({ settings: { ...s.settings, ...delta } })));
  useSettings.setState({ patch });
  await render(createElement(OptionsPanel, { initial: "github" }));
  expect(text()).toContain("Signed in with gh: home, work.");
  expect(text()).toContain("garden: home worked last time");
  await type(field("Owner"), "Acme");
  await type(field("Account"), "work");
  await click(button("Set"));
  expect(useSettings.getState().settings.github.accounts).toBe("acme=work");
  await click(button("Stop using work for acme"));
  expect(useSettings.getState().settings.github.accounts).toBe("");
  const hosts = field("Other GitHub hosts");
  await type(hosts, "https://git.example.com/x");
  expect(text()).toContain("Only names of hosts");
  await act(async () => void hosts.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(useSettings.getState().settings.github.hosts).toBe("");
  await type(hosts, "Git.example.com");
  await act(async () => void hosts.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
  expect(useSettings.getState().settings.github.hosts).toBe("git.example.com");
});

it("the extension's settings page has no GitHub part", async () => {
  setHost(extensionHost);
  await render(createElement(OptionsPanel));
  expect([...document.querySelectorAll("nav button")].map((b) => b.textContent)).not.toContain("GitHub");
});

// ── Pictures ────────────────────────────────────────────────────────────

it("a document's pictures come from its folder first, then from the rest of its repository", async () => {
  const asked: string[] = [];
  bridge.readFile = vi.fn(async ({ folderId, relPath }) => {
    asked.push(`${folderId} ${relPath}`);
    if (folderId.startsWith("github:") && relPath === "img/logo.png") return new Uint8Array([1]);
    throw new Error("not there");
  });
  URL.createObjectURL = vi.fn(() => "blob:picture");
  const file = Object.values(useLibrary.getState().files)[0]!;
  expect(await assetsFor(file).resolve("../img/logo.png")).toBe("blob:picture");
  expect(await assetsFor(file).resolve("/img/logo.png")).toBe("blob:picture");
  expect(asked.filter((a) => a.startsWith("github:"))).toEqual(["github:g1 img/logo.png", "github:g1 img/logo.png"]);
  useWindow.setState({ project: { ...project, folders: [{ ...folder, source: { kind: "local" } }] } });
  expect(await assetsFor(file).resolve("../img/logo.png")).toBeNull();
});

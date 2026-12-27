import { extname } from "node:path";
import { isFormatEnabled } from "../../../../chrome-ext/src/app/settings";
import { TASK_EXTS } from "../../../../chrome-ext/src/app/taskViews";
import { fileId, type FileAddress, type Project } from "../../shared/contract";
import type { ContentRequest, FoldAction, NoteAction, ViewName, WindowView } from "../../shared/requests/content";
import { APPEARANCE_KEY, hasOwn, OWN_THEME_KEYS, readOwn, withOwn, type OwnAppearance, type OwnThemeKey } from "../../shared/appearance";
import { UserError, withNotes } from "../errors";
import { readProjectFile } from "../files";
import { sameFile } from "../match";
import { CURRENT, revisionInfo, revisionNamed, storedRevisions, textOf, unifiedDiff } from "../revisions";
import { headless, setFullScreen } from "../screen";
import { MAX_SEARCH_BYTES } from "../search";
import { defaults, describe, parseValue, SETTINGS, settingNamed, STORED_KEYS, type SettingInfo, type SettingSpec, type Stored } from "../settings";
import { findTasks, TaskCache, tooLarge } from "../tasks";
import { appearanceChanged, changeZoom, MAX_ZOOM_PERCENT, MIN_ZOOM_PERCENT } from "../zoom";
import type { CommandContext, Handlers } from "./handlers";

/** Tasks of the files read before; see TaskCache. */
const taskCache = new TaskCache();
/** How long macOS may take to go in or out of full screen. */
const FULL_SCREEN_TIMEOUT_MS = 3000;

export const contentHandlers: Handlers<ContentRequest> = {
  "view.show": (r, c) => viewOf(c, c.find(r.project), r.other),
  async "view.scroll"(r, c) {
    const project = c.find(r.project);
    await c.ask(project, { ask: "view.scroll", other: r.other, to: r.to });
    return viewOf(c, project, r.other);
  },
  async "view.set"(r, c) {
    const project = c.find(r.project);
    if (r.name === "zoom" || r.name === "full-screen") await setWindowView(c, project, r.name, r.value);
    else await c.ask(project, { ask: "view.set", name: r.name, value: r.value });
    return viewOf(c, project);
  },

  "settings.list": (r, c) => {
    const view = settingsView(c, r.project);
    return SETTINGS.map(view);
  },
  "settings.get": (r, c) => settingsView(c, r.project)(settingNamed(r.name)),
  async "settings.set"(r, c) {
    const spec = settingNamed(r.name);
    const value = parseValue(spec, r.value);
    if (r.project !== undefined) {
      const project = c.find(r.project);
      saveOwn(c, project, { ...ownOf(c, project), [ownKey(spec)]: value });
      return settingsView(c, r.project)(spec);
    }
    const stored = storedSettings(c);
    spec.write(stored, value);
    await saveSettings(c, stored, [spec]);
    return describe(stored, spec);
  },
  async "settings.reset"(r, c) {
    if (r.project !== undefined) {
      const project = c.find(r.project);
      const specs = r.name === undefined ? SETTINGS.filter((s) => ownable(s) !== null) : [settingNamed(r.name)];
      const own = ownOf(c, project);
      for (const spec of specs) delete own[ownKey(spec)];
      saveOwn(c, project, own);
      return specs.map(settingsView(c, r.project));
    }
    const specs = r.name === undefined ? SETTINGS : [settingNamed(r.name)];
    const stored = storedSettings(c);
    const fresh = defaults();
    for (const spec of specs) spec.write(stored, spec.read(fresh));
    await saveSettings(c, stored, specs);
    return specs.map((spec) => describe(stored, spec));
  },

  "note.list": (r, c) => askNotes(c, r.path, { do: "list" }),
  "note.add": (r, c) => askNotes(c, r.path, { do: "add", line: r.line, text: r.text }),
  "note.edit": (r, c) => askNotes(c, r.path, { do: "edit", note: r.note, text: r.text }),
  "note.remove": (r, c) => askNotes(c, r.path, { do: "remove", note: r.note }),
  "note.clear": (r, c) => askNotes(c, r.path, { do: "clear" }),
  "note.export": (r, c) => askNotes(c, r.path, { do: "export" }),

  "fold.list": (r, c) => askFolds(c, r.path, { do: "list" }),
  "fold.close": (r, c) => askFolds(c, r.path, { do: "close", sections: r.sections }),
  "fold.open": (r, c) => askFolds(c, r.path, { do: "open", sections: r.sections }),

  async "revision.on"(r, c) {
    const f = revisionFile(c, r.path);
    await f.store.track(f.key);
    // As in the window: turning revisions on saves the text as it is now.
    await f.store.appendRevision(f.key, await f.current(), Date.now());
    return f.done();
  },
  async "revision.off"(r, c) {
    const f = revisionFile(c, r.path);
    await f.store.untrack(f.key);
    return f.done();
  },
  async "revision.save"(r, c) {
    const f = revisionFile(c, r.path);
    if (!(await f.store.isTracked(f.key))) throw new UserError("invalid", `Revisions are off for ${f.path}. Turn them on: filemark revision on ${f.path}`);
    const saved = await f.store.appendRevision(f.key, await f.current(), Date.now(), true);
    const revisions = await f.store.listRevisions(f.key);
    const number = saved ? revisions.findIndex((v) => v.id === saved.revision.id) + 1 : 0;
    return { ...(await f.done()), saved: number || null };
  },
  "revision.list": (r, c) => revisionFile(c, r.path).status(),
  async "revision.show"(r, c) {
    const f = revisionFile(c, r.path);
    const text = textOf(await f.store.listRevisions(f.key), r.revision, r.revision === CURRENT ? await f.current() : "");
    return { path: f.path, revision: r.revision, text };
  },
  async "revision.diff"(r, c) {
    const f = revisionFile(c, r.path);
    return { path: f.path, ...unifiedDiff(await f.store.listRevisions(f.key), await f.current(), f.path, r.from, r.to) };
  },
  async "revision.view"(r, c) {
    const f = revisionFile(c, r.path);
    const revision = revisionNamed(await f.store.listRevisions(f.key), r.revision);
    mustShow(c, f.project, f.address, f.path, "Only the file the window shows can show an old revision.");
    await c.ask(f.project, { ask: "revision.view", file: f.address, revision: revision.id });
    return { path: f.path, revision: Number(r.revision) };
  },
  async "revision.restore-view"(r, c) {
    const f = revisionFile(c, r.path);
    mustShow(c, f.project, f.address, f.path, "Only the file the window shows can show an old revision.");
    await c.ask(f.project, { ask: "revision.view", file: f.address, revision: null });
    return { path: f.path, revision: null };
  },
  async "revision.remove"(r, c) {
    const f = revisionFile(c, r.path);
    const revision = revisionNamed(await f.store.listRevisions(f.key), r.revision);
    await f.store.removeRevision(f.key, revision.id);
    return { ...(await f.done()), removed: Number(r.revision) };
  },
  async "revision.clear"(r, c) {
    const f = revisionFile(c, r.path);
    await f.store.clearRevisions(f.key);
    // As the window's Clear: start again from the text as it is now.
    if (await f.store.isTracked(f.key)) await f.store.appendRevision(f.key, await f.current(), Date.now());
    return f.done();
  },

  async tasks(r, c) {
    const located = r.file === undefined ? null : c.locate(r.file);
    const project = r.project === undefined ? located!.project : c.find(r.project);
    if (located && located.project.id !== project.id) throw new UserError("invalid", `${r.file} is not in project "${project.name}".`);
    const settings = storedSettings(c).settings;
    const only = located ? c.pathOf(project, located.address) : null;
    const skipped: string[] = [];
    const files = (await c.files(project)).filter(({ entry, path }) => {
      const ext = extname(entry.name).slice(1).toLowerCase();
      if (!TASK_EXTS.has(ext) || !isFormatEnabled(settings, ext)) return false;
      if (entry.size <= MAX_SEARCH_BYTES) return true;
      if (only === null || only === path) skipped.push(`Not read: ${path}, ${tooLarge(entry.size)}.`);
      return false;
    });
    // The one file asked for can't be read: that is no empty list.
    if (only !== null && skipped.length) throw new UserError("not_supported", `${skipped[0]} Its tasks are not listed.`);
    const read = (path: string): Promise<string> =>
      // As in the panel: a file that can't be read has no tasks.
      readProjectFile(path).then((b) => b.toString("utf8"), () => "");
    const tasks = await taskCache.read(
      project.id,
      files.map(({ entry, path }) => ({ path, relPath: entry.relPath, stamp: `${entry.size}:${entry.mtimeMs}` })),
      read,
    );
    return withNotes(findTasks(tasks, { filter: r.filter, sort: r.sort, only: only === null ? undefined : (path) => path === only }), skipped);
  },
};

/** `view show`: the window's part, with what only the app knows. */
async function viewOf(c: CommandContext, project: Project, other?: boolean) {
  const view = (await c.ask(project, { ask: "view.show", other })) as WindowView;
  const browser = c.windows.forProject(project.id)!.browser;
  const { file, ...rest } = view;
  return {
    project: project.name,
    path: file ? c.pathOf(project, file) : null,
    ...rest,
    zoom: Math.round(browser.webContents.getZoomFactor() * 100),
    fullScreen: browser.isFullScreen(),
  };
}

async function setWindowView(c: CommandContext, project: Project, name: Extract<ViewName, "zoom" | "full-screen">, value: string): Promise<void> {
  await viewOf(c, project); // says how to open the window when it is closed
  const win = c.windows.forProject(project.id)!;
  const { browser } = win;
  if (name === "zoom") {
    const percent = Number(value.replace(/%$/, ""));
    if (!Number.isInteger(percent) || percent < MIN_ZOOM_PERCENT || percent > MAX_ZOOM_PERCENT) {
      throw new UserError("invalid", `Zoom is a percent from ${MIN_ZOOM_PERCENT} to ${MAX_ZOOM_PERCENT}, not "${value}".`);
    }
    return changeZoom(c.state, c.windows.all(), win, { percent });
  }
  if (headless) throw new UserError("not_supported", "Full screen is not available while Filemark runs hidden.");
  const want = value === "on";
  if (browser.isFullScreen() === want) return;
  setFullScreen(browser);
  const end = Date.now() + FULL_SCREEN_TIMEOUT_MS;
  while (browser.isFullScreen() !== want) {
    if (Date.now() > end) throw new UserError("internal", "The window did not change full screen in time.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A copy of the settings in use, to change and save. */
const storedSettings = (c: CommandContext): Stored => structuredClone(c.state.settings.stored);

/** Writes these settings to settings.jsonc; open windows read them again. */
function saveSettings(c: CommandContext, stored: Stored, specs: SettingSpec[]): Promise<void> {
  return c.state.settings.write(new Map(specs.map((spec) => [spec, spec.read(stored)])));
}

/** The theme value a project can keep for itself, or null. */
function ownable(spec: SettingSpec): OwnThemeKey | null {
  const key = spec.fields[0] as OwnThemeKey;
  return spec.part === "theme" && OWN_THEME_KEYS.includes(key) ? key : null;
}

function ownKey(spec: SettingSpec): OwnThemeKey {
  const key = ownable(spec);
  if (key) return key;
  const names = SETTINGS.filter((s) => ownable(s) !== null).map((s) => s.name);
  throw new UserError("invalid", `${spec.name} is the same for every project. Only these can differ: ${names.join(", ")}.`);
}

const ownOf = (c: CommandContext, project: Project): OwnAppearance => readOwn(c.state.shelf(project.id).value[APPEARANCE_KEY]);

function saveOwn(c: CommandContext, project: Project, own: OwnAppearance): void {
  const shelf = c.state.shelf(project.id);
  if (hasOwn(own)) shelf.value[APPEARANCE_KEY] = own;
  else delete shelf.value[APPEARANCE_KEY];
  shelf.save();
  const win = c.windows.forProject(project.id);
  if (win) appearanceChanged(c.state, win);
  c.windows.broadcast({ type: "settings-changed", key: STORED_KEYS.theme });
}

/** Settings as everyone shares them, or as this project shows them. */
function settingsView(c: CommandContext, projectName: string | undefined): (spec: SettingSpec) => SettingInfo {
  const stored = storedSettings(c);
  if (projectName === undefined) return (spec) => describe(stored, spec);
  const own = ownOf(c, c.find(projectName));
  const shown = { ...stored, theme: withOwn(stored.theme, own) };
  return (spec) => {
    const key = ownable(spec);
    return { ...describe(shown, spec), ...(key && { own: own[key] !== undefined }) };
  };
}

/** Notes live in the window, for the file it shows. */
function askNotes(c: CommandContext, path: string, action: NoteAction): Promise<unknown> {
  const { project, address } = c.locate(path);
  mustShow(c, project, address, path, "Notes are kept only for the file the window shows, while the window is open.");
  return c.ask(project, { ask: "note", file: address, action });
}

function askFolds(c: CommandContext, path: string, action: FoldAction): Promise<unknown> {
  const { project, address } = c.locate(path);
  mustShow(c, project, address, path, "Sections are folded in the window, for the file it shows.");
  return c.ask(project, { ask: "fold", file: address, action });
}

/** When the window is open, it must show this file. A closed window is left to
 *  `ask`, which names the command that opens it. */
function mustShow(c: CommandContext, project: Project, address: FileAddress, path: string, why: string): void {
  const session = c.state.session(project.id).value;
  if (!c.windows.isOpen(project.id) || sameFile(session.active, address)) return;
  // Shown on the side that is not active: commands act on the active side.
  if (session.split && sameFile(session.split.other.active, address)) throw new UserError("invalid", `${why} It is shown on the side that is not active. Make that side active first: filemark side focus`);
  throw new UserError("invalid", `${why} The window shows another file. Show it first: filemark open ${path} --background`);
}

/** A file's stored revisions, and a window that shows it follows each change. */
function revisionFile(c: CommandContext, input: string) {
  const { project, address } = c.locate(input);
  const path = c.pathOf(project, address) ?? input;
  const store = storedRevisions(c.state.shelf(project.id));
  const key = fileId(address);
  const status = async () => ({
    path,
    tracked: await store.isTracked(key),
    revisions: (await store.listRevisions(key)).map(revisionInfo),
  });
  return {
    project,
    address,
    path,
    store,
    key,
    status,
    current: async (): Promise<string> => (await readProjectFile(path)).toString("utf8"),
    async done() {
      if (c.windows.isOpen(project.id)) await c.ask(project, { ask: "revision.reload", file: address });
      return status();
    },
  };
}

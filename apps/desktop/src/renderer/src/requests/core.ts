import { MIN_PANE_SHARE } from "../../../shared/contract";
import { didYouMean } from "../../../shared/nearest";
import type { CoreWindowRequest, EntryChoices, PaletteEntry, RunResult, SideAnswer } from "../../../shared/requests/core";
import { GUIDE_NAMES, guidePlace } from "../../../shared/guideNames";
import { guideOf } from "../../../shared/guides";
import { watchAttempts, type AttemptWatch } from "../bridge";
import { allCommands, commandById, titleOf, type Command } from "../commands";
import { keysOf } from "../keys";
import type { Choice, Page } from "../palette";
import { useLibrary } from "@/app/store";
import { SETTINGS_SECTIONS } from "@/options/OptionsApp";
import { fileId, saveSession } from "../library";
import { closeOtherSide, focusSide, hiddenSide, moveToOtherSide, openBeside, setRatio, setTogether, useSplit, viewOf } from "../split";
import { BROWSER_ONLY } from "../settingsSections";
import { HELP_TOPICS, useWindow } from "../windowState";
import { RequestError, type Handlers } from "./handlers";

/** How long `run` waits for the work an entry started (bridge calls). */
const SETTLE_TIMEOUT_MS = 15_000;

export const coreRequests: Handlers<CoreWindowRequest> = {
  commands: (): PaletteEntry[] =>
    allCommands().map((c) => ({
      id: c.id,
      title: titleOf(c),
      group: c.group,
      keys: keysOf(c),
      available: c.when?.() ?? true,
      wantsValue: c.page !== undefined,
      listed: c.listed !== false,
    })),
  choices: async ({ id, values }): Promise<EntryChoices> => {
    const command = entry(id);
    if (!command.page) {
      if (values.length) throw new RequestError("invalid", `"${titleOf(command)}" takes no value.`);
      return { kind: "none" };
    }
    const page = await follow(command, command.page(), values);
    if (!page) return { kind: "none" };
    if ("prompt" in page) return { kind: "text", prompt: page.prompt, value: page.value };
    const choices = await page.load();
    return {
      kind: "list",
      prompt: page.placeholder,
      choices: choices.map((c) => ({ value: typeable(c, choices), title: clean(c.title), detail: c.detail ?? null, mark: c.mark ?? null })),
    };
  },
  run: ({ id, values, confirmed }) => runEntry(entry(id), values, confirmed),
  async side({ action }): Promise<SideAnswer> {
    const { activeFileId, openTabs } = useLibrary.getState();
    const split = useSplit.getState().split;
    const noSplit = "The window shows one side. Open a file on the other side first: filemark side open";
    switch (action.kind) {
      case "open":
        if (!activeFileId) throw new RequestError("invalid", "No file is shown, so there is nothing to open on the other side.");
        await openBeside(activeFileId);
        break;
      case "focus":
        if (!split) throw new RequestError("invalid", noSplit);
        focusSide(action.side ?? (split.side === "left" ? "right" : "left"));
        break;
      case "move":
        if (!activeFileId) throw new RequestError("invalid", "No file is shown, so there is no tab to move.");
        if (!split && openTabs.length < 2) throw new RequestError("invalid", "This is the only tab, so moving it would change nothing. To see it twice: filemark side open");
        await moveToOtherSide();
        break;
      case "close":
        closeOtherSide();
        break;
      case "together":
        if (!split) throw new RequestError("invalid", noSplit);
        setTogether(action.on);
        break;
      case "share":
        if (!split) throw new RequestError("invalid", noSplit);
        if (action.percent < MIN_PANE_SHARE * 100 || action.percent > 100 - MIN_PANE_SHARE * 100) {
          throw new RequestError("invalid", `The left side can take ${MIN_PANE_SHARE * 100} to ${100 - MIN_PANE_SHARE * 100} percent, not ${action.percent}.`);
        }
        setRatio(action.percent / 100, false);
        break;
      case "show":
        return sideAnswer();
    }
    await saveSession();
    return sideAnswer();
  },
  show({ page, part }) {
    const { show } = useWindow.getState();
    if (page === "help") {
      // A guide by its name, or a heading in one: "github#add-from-a-link".
      const guide = part === undefined || isOneOf(part, HELP_TOPICS) ? null : guidePlace(part);
      if (guide) {
        const headings = guideOf(guide.name).sections.map((s) => s.slug);
        if (guide.heading && !headings.includes(guide.heading)) throw new RequestError("not_found", `The guide "${guide.name}" has no heading "${guide.heading}". Headings: ${headings.join(", ")}.`);
        return show({ kind: "guide", ...guide });
      }
      if (part !== undefined && !isOneOf(part, HELP_TOPICS)) throw new RequestError("not_found", `No help topic or guide "${part}".${didYouMean(part, [...HELP_TOPICS, ...GUIDE_NAMES])} Topics: ${HELP_TOPICS.join(", ")}. Guides: ${GUIDE_NAMES.join(", ")}.`);
      return show({ kind: "help", ...(part !== undefined && { topic: part }) });
    }
    const sections = SETTINGS_SECTIONS.filter((s) => !BROWSER_ONLY.includes(s.id)).map((s) => s.id);
    if (part !== undefined && !isOneOf(part, sections)) throw new RequestError("not_found", `No settings section "${part}". Sections: ${sections.join(", ")}.`);
    show({ kind: "settings", ...(part !== undefined && { section: part }) });
  },
  async star({ file, starred }) {
    const id = fileId(file);
    const shown = useLibrary.getState().files[id];
    if (!shown) throw new RequestError("not_found", "The window does not list this file. Its kind of file may be turned off in the settings.");
    if (Boolean(shown.starred) !== starred) await useLibrary.getState().toggleStar(id);
  },
  "recent.clear": () => useLibrary.getState().clearRecent(),
  "folder.expand"({ folderId, dir, open }) {
    const s = useLibrary.getState();
    const sections = { ...s.sidebarSections };
    const tree = { ...s.sidebarTreeCollapsed };
    if (dir === "") sections[`folder:${folderId}`] = open;
    else {
      // Opened, so it can be seen: the folders around it too.
      if (open) {
        sections[`folder:${folderId}`] = true;
        for (let at = dir.indexOf("/"); at !== -1; at = dir.indexOf("/", at + 1)) tree[dir.slice(0, at)] = false;
      }
      tree[dir] = !open;
    }
    s.setSidebarCollapseState(sections, tree);
  },
  "folder.label": ({ folderId, label }) => useLibrary.getState().setFolderLabel(folderId, label),
};

const isOneOf = <T extends string>(value: string, list: readonly T[]): value is T => (list as readonly string[]).includes(value);

function entry(id: string): Command {
  const command = commandById(id);
  if (command) return command;
  const ids = allCommands().map((c) => c.id);
  throw new RequestError("not_found", `No palette entry "${id}".${didYouMean(id, ids)} See them all: filemark commands`);
}

/** Its title without the indent of a heading or a trailing "…". */
const clean = (text: string): string => text.replaceAll("\u2003", "").replace(/…$/, "").trim();
const norm = (text: string): string => clean(text).toLowerCase();

/** What to type to pick this choice: its title when that is unique, else its
 *  detail (a file's path), else its id. */
function typeable(choice: Choice, all: Choice[]): string {
  const unique = (text: string | undefined, of: (c: Choice) => string | undefined): boolean =>
    text !== undefined && all.filter((c) => of(c) !== undefined && norm(of(c)!) === norm(text)).length === 1;
  if (unique(choice.title, (c) => c.title)) return clean(choice.title);
  if (unique(choice.detail, (c) => c.detail)) return choice.detail!;
  return choice.id;
}

/** The choice a typed value means: its id, its title or detail, or the one
 *  title that contains it. */
function pick(choices: Choice[], value: string, what: string): Choice {
  const wanted = norm(value);
  const byId = choices.filter((c) => c.id === value);
  if (byId.length === 1) return byId[0]!;
  const exact = choices.filter((c) => norm(c.title) === wanted || (c.detail !== undefined && norm(c.detail) === wanted));
  if (exact.length === 1) return exact[0]!;
  const partial = exact.length ? exact : choices.filter((c) => norm(c.title).includes(wanted) || (c.detail !== undefined && norm(c.detail).includes(wanted)));
  if (partial.length === 1) return partial[0]!;
  if (partial.length > 1) {
    const list = partial.slice(0, 10).map((c) => `  ${typeable(c, choices)}`).join("\n");
    throw new RequestError("ambiguous", `More than one choice of "${what}" matches "${value}":\n${list}`);
  }
  if (choices.length === 0) throw new RequestError("not_found", `"${what}" has nothing to choose from right now.`);
  throw new RequestError("not_found", `"${what}" has no choice "${value}".${didYouMean(value, choices.map((c) => clean(c.title)))}`);
}

/** Answers the pages one value at a time. Returns the page that still waits for
 *  a value, or null when a value ran something; `act` false only looks. */
async function follow(command: Command, first: Page, values: string[], act = false): Promise<Page | null> {
  let page: Page = first;
  const what = titleOf(command);
  for (const [i, typed] of values.entries()) {
    const last = i === values.length - 1;
    // As typed in the palette: ">reload" on Go to file is a command.
    const routed = "prompt" in page ? undefined : page.route?.(typed);
    if (routed) page = routed.page;
    const value = routed ? routed.query : typed;
    if ("prompt" in page) {
      if (!last) throw new RequestError("invalid", `"${what}" takes one line of text, then nothing more. Did not expect "${values[i + 1]}".`);
      if (act) page.submit(value);
      return null;
    }
    const choice = pick(await page.load(), value, what);
    if (choice.page) {
      page = choice.page();
      continue;
    }
    if (!last) throw new RequestError("invalid", `"${what}" needs no more values after "${value}". Did not expect "${values[i + 1]}".`);
    if (act) await choice.run?.();
    return null;
  }
  return page;
}

async function runEntry(command: Command, values: string[], confirmed: boolean): Promise<RunResult> {
  const title = titleOf(command);
  if (command.when && !command.when()) throw new RequestError("invalid", `"${title}" can't be used now, for example because no file is open.`);
  if (!command.page && values.length) throw new RequestError("invalid", `"${title}" takes no value.`);

  const watch: AttemptWatch = { pending: new Set(), errors: [] };
  let asked: string | null = null;
  let message: string | null = null;
  const confirm = window.confirm;
  // Nothing may wait on screen for an answer: the command line gave it.
  window.confirm = (question) => {
    asked = String(question ?? "");
    return confirmed;
  };
  const stopNotices = useWindow.subscribe((now, before) => {
    if (now.notice && now.notice !== before.notice) message = now.notice;
  });
  watchAttempts(watch);
  try {
    if (command.page) {
      const left = await follow(command, command.page(), values, true);
      if (left) {
        const kind = "prompt" in left ? "a line of text" : "a choice";
        throw new RequestError("invalid", `"${title}" needs ${kind}. See what it takes: filemark run ${command.id}${values.map((v) => ` ${quoteWord(v)}`).join("")} --choices`);
      }
    } else {
      await command.run!();
    }
    await settle(watch);
  } finally {
    watchAttempts(null);
    stopNotices();
    window.confirm = confirm;
  }
  if (asked !== null && !confirmed) {
    const question = (asked as string).split("\n")[0];
    throw new RequestError("invalid", `"${title}" asks first in the app: "${question}" Nothing was done. Add --yes to do it.`);
  }
  if (watch.errors.length) throw new RequestError("internal", watch.errors.join("\n"));
  return { id: command.id, title, message, windowClosed: false };
}

/** Waits for the bridge calls the entry started, and those they started. */
async function settle(watch: AttemptWatch): Promise<void> {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS;
  while (watch.pending.size && Date.now() < deadline) {
    const now = [...watch.pending];
    await Promise.race([Promise.allSettled(now), new Promise((r) => setTimeout(r, deadline - Date.now()))]);
    for (const p of now) watch.pending.delete(p);
  }
}

const quoteWord = (word: string): string => (/^[\w@%+=:,./-]+$/.test(word) ? word : `"${word.replaceAll('"', '\\"')}"`);

/** What only the window knows about its sides: the one hidden for lack of room, and each side's view. */
function sideAnswer(): SideAnswer {
  // With one side, viewOf gives that side's view for either.
  return { hidden: hiddenSide(), views: { left: viewOf("left"), right: viewOf("right") } };
}

import { basename, dirname, isAbsolute } from "node:path";
import type { EditRequest, EditResult, EntryChange, SavedFiles } from "../../shared/requests/edit";
import type { LinksUpdate } from "../../shared/requests/links";
import type { CommandContext } from "./handlers";
import { updateLinks } from "../linkMoves";
import { copyEntries, createEntry, moveEntries, renameEntry, redoLast, trashEntries, undoLast, unsavedList, writeFromCli } from "../edit/actions";
import { folderFor, showAll } from "../edit/calls";
import { compareDiff } from "../edit/compareText";
import { appsFor } from "../edit/openWith";
import { checkedPath } from "../edit/places";
import { UserError } from "../errors";
import { asWriter } from "../review/writer";
import { openTerminal, openWithApp } from "../screen";
import type { Handlers } from "./handlers";

/** For the command line: paths only, the same in text and --json. */
interface ChangeRow {
  op: EntryChange["op"];
  from?: string;
  to?: string;
  kind: "file" | "folder";
}

export interface ChangesAnswer {
  changes: ChangeRow[];
  undo: string | null;
  redo: string | null;
  /** After a rename or move: the links that pointed at the old place, changed or (without --update-links) only listed. */
  links?: LinksUpdate;
}

function rows(result: EditResult): ChangesAnswer {
  const changes = result.changes.map((ch): ChangeRow => {
    switch (ch.op) {
      case "created":
        return { op: ch.op, to: ch.to.path, kind: ch.to.kind };
      case "trashed":
        return { op: ch.op, from: ch.from.path, to: ch.trash, kind: ch.from.kind };
      default:
        return { op: ch.op, from: ch.from.path, to: ch.to.path, kind: ch.to.kind };
    }
  });
  return { changes, undo: result.undo, redo: result.redo, ...(result.links && { links: result.links }) };
}

const refs = (paths: string[]) => paths.map((path) => ({ path }));

/**
 * A change by a Filemark command is the user's own, not another program's.
 * While a review is open in a project that holds one of the paths, it is an
 * agent's edit to review, so it shows in Changes like any other program's.
 */
function byCommand<T>(c: CommandContext, paths: readonly string[], work: () => Promise<T>): Promise<T> {
  const inside = (folder: string, path: string) => path === folder || path.startsWith(`${folder}/`);
  const reviewed = c.state.projects.some(
    (p) => p.folders.some((f) => paths.some((path) => inside(f.path, path))) && c.state.review(p.id).value.requests.some((r) => r.state === "open"),
  );
  return asWriter(reviewed ? "outside" : "command", work);
}

/** A rename or move, then the links that led to the old places: rewritten when asked, else listed. */
async function withLinks(c: CommandContext, result: EditResult, write: boolean): Promise<ChangesAnswer> {
  const moves = result.changes.flatMap((ch) => (ch.op === "moved" ? [{ from: ch.from.path, to: ch.to.path }] : []));
  return { ...rows(result), links: await updateLinks(c, moves, write) };
}

/** `file new`, `file rename` and the rest: changes on disk from the command line.
 *  They are the user's own, except while a review is open (see byCommand); a rename takes everything kept with it. */
export const editHandlers: Handlers<EditRequest> = {
  "file.new": async (r, c) => rows(await byCommand(c, [r.path], () => createEntry(c, null, { path: dirname(r.path) }, basename(r.path), "file", r.text ?? ""))),
  "file.mkdir": async (r, c) => rows(await byCommand(c, [r.path], () => createEntry(c, null, { path: dirname(r.path) }, basename(r.path), "folder"))),
  "file.rename": async (r, c) => withLinks(c, await renameEntry(c, null, { path: r.path }, r.name), r.updateLinks),
  "file.move": async (r, c) => withLinks(c, await moveEntries(c, null, refs(r.paths), { path: r.to }), r.updateLinks),
  "file.copy": async (r, c) => rows(await byCommand(c, [r.to], () => copyEntries(c, null, refs(r.paths), { path: r.to }, false))),
  "file.duplicate": async (r, c) => rows(await byCommand(c, r.paths, () => copyEntries(c, null, refs(r.paths), null, true))),
  "file.delete": async (r, c) => rows(await byCommand(c, r.paths, () => trashEntries(c, null, refs(r.paths), r.recursive))),
  "file.undo": async (r, c) => {
    const project = c.find(r.project);
    return { project: project.name, ...rows(await undoLast(c, project)) };
  },
  "file.redo": async (r, c) => {
    const project = c.find(r.project);
    return { project: project.name, ...rows(await redoLast(c, project)) };
  },
  "file.write": async (r, c) => {
    const answer = await byCommand(c, [r.path], () => writeFromCli(c, r.path, r.text, r.create, r.force));
    if (answer.kind === "conflict") throw new UserError("invalid", `${r.path} changed while it was being written. Nothing was written; try again.`);
    return { path: answer.file.path, bytes: answer.version.size, hash: answer.version.hash };
  },
  "file.unsaved": (r, c) => {
    const project = c.find(r.project);
    const files = unsavedList(c, project)
      .map((u) => ({ path: c.pathOf(project, u.file) ?? u.file.path, savedAt: new Date(u.savedAt).toISOString(), chars: u.text.length }))
      .sort((a, b) => a.path.localeCompare(b.path));
    return { project: project.name, files };
  },
  "file.show-all": async (r, c) => {
    const project = c.find(r.project);
    const listing = await showAll(c, project, r.on);
    return { project: project.name, on: r.on, files: listing.reduce((n, l) => n + l.files.length, 0), emptyFolders: listing.reduce((n, l) => n + l.emptyFolders.length, 0) };
  },
  "file.terminal": async (r, c) => {
    const dir = await folderFor(checkedPath(c, { path: r.path }, null));
    await openTerminal(dir);
    return { path: dir };
  },
  "file.open-with": async (r, c) => {
    const path = checkedPath(c, { path: r.path }, null);
    if (r.list) return { path, apps: await appsFor(path), opened: null };
    let app: string | undefined;
    if (r.app !== undefined) {
      if (isAbsolute(r.app)) app = r.app;
      else {
        const apps = await appsFor(path);
        const want = r.app.toLowerCase().replace(/\.app$/, "");
        app = apps.find((a) => a.name.toLowerCase() === want)?.path;
        if (!app) throw new UserError("not_found", `No app named "${r.app}" opens ${basename(path)}. Apps that can: ${apps.map((a) => a.name).join(", ") || "none"}.`);
      }
    }
    await openWithApp(path, app);
    return { path, apps: null, opened: app ?? "default" };
  },
  "file.edit": async (r, c) => {
    const { project, address } = c.locate(r.path);
    await c.ask(project, { ask: "edit.open", file: address, on: r.on, preview: r.preview });
    return { path: r.path, project: project.name, editing: r.on, preview: r.preview };
  },
  "file.save": async (r, c) => {
    const project = r.path !== undefined ? c.locate(r.path).project : c.find(r.project);
    const file = r.path !== undefined ? c.locate(r.path).address : null;
    const saved = (await c.ask(project, { ask: "edit.save", file })) as SavedFiles;
    return { project: project.name, saved: saved.saved.map((f) => f.path), conflicts: saved.conflicts.map((f) => f.path) };
  },
  "file.revert": async (r, c) => {
    const { project, address } = c.locate(r.path);
    await c.ask(project, { ask: "edit.revert", file: address });
    return { path: r.path, project: project.name };
  },
  "file.compare": async (r, c) => {
    if (r.diff) return compareDiff(c, r.path, r.with);
    const { project, address } = c.locate(r.path);
    const other = r.with !== undefined ? c.locate(r.with) : null;
    if (other && other.project.id !== project.id) throw new UserError("invalid", "Both files must be in the same project to compare them in its window.");
    await c.ask(project, { ask: "edit.compare", file: address, with: other?.address ?? null });
    return { path: r.path, with: r.with ?? null, project: project.name };
  },
};

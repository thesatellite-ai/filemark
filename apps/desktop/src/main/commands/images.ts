import { stat } from "node:fs/promises";
import { basename, dirname } from "node:path";
import type { FileAddress, Project } from "../../shared/contract";
import type { DrawnImages, ExportedImages, ImagesRequest } from "../../shared/requests/images";
import { isSettingsFile } from "../../shared/settingsAddress";
import { UserError } from "../errors";
import { isRenderable } from "../fileRules";
import { statFile } from "../files";
import type { CommandContext, Handlers } from "./handlers";

/** A document with hundreds of diagrams takes minutes. */
const DRAW_TIMEOUT_MS = 10 * 60_000;

/** The project of the file, for pictures in its other folders. A file in no
 *  project is drawn too, with its own folder standing in for one. */
function placeOf(c: CommandContext, path: string): { project: Project; file: FileAddress } {
  try {
    const { project, address } = c.locate(path);
    if (!isSettingsFile(address)) return { project, file: address };
  } catch (err) {
    if (!(err instanceof UserError)) throw err;
  }
  const dir = dirname(path);
  const folder = { id: "alone", path: dir, label: basename(dir) || dir, source: { kind: "local" as const } };
  return { project: { id: "alone", name: folder.label, folders: [folder], addedAt: 0, lastOpenedAt: null }, file: { folderId: folder.id, relPath: basename(path) } };
}

export const imagesHandlers: Handlers<ImagesRequest> = {
  async "export.images"(r, c): Promise<ExportedImages> {
    const found = await stat(r.path).catch(() => null);
    if (!found?.isFile()) throw new UserError("not_found", `There is no file at ${r.path}`);
    if (!isRenderable(r.path)) throw new UserError("not_supported", `Filemark does not show this kind of file: ${r.path}`);
    const { project, file } = placeOf(c, r.path);
    const folder = project.folders.find((f) => f.id === file.folderId)!;
    const entry = await statFile(folder, r.path, file.relPath);
    if (!entry) throw new UserError("not_found", `There is no file at ${r.path}`);
    const answer = await c.windows.draw({ project, file, entry, dir: r.out, replace: r.replace }, (win) =>
      win.request({ ask: "images.export", file, format: r.format, only: r.only }, DRAW_TIMEOUT_MS),
    );
    if (!answer.ok) throw new UserError(answer.error.code, answer.error.message);
    return { path: r.path, folder: r.out, ...(answer.data as DrawnImages) };
  },
};

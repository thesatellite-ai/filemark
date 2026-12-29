import { exportImages, type ImageKind } from "@filemark/core";
import { documentBox } from "@/app/imageExport";
import { useLibrary, viewOfFile } from "@/app/store";
import type { DrawnImages, ImageChoice, ImageType, ImagesWindowRequest } from "../../../shared/requests/images";
import { bridge } from "../bridge";
import { bytesOf, readPicture } from "../images";
import { fileId } from "../library";
import { RequestError, type Handlers } from "./handlers";

/** A very large document takes this long to show. */
const SHOW_MS = 60_000;
const LOOK_MS = 50;

const KIND_OF: Record<ImageChoice, ImageKind> = { diagrams: "diagram", charts: "chart", images: "picture" };
const typeOf = (kind: ImageKind): ImageType => (kind === "picture" ? "image" : kind);

/** The page of the file, once it is drawn. */
async function shown(id: string): Promise<HTMLElement> {
  const until = Date.now() + SHOW_MS;
  for (;;) {
    const library = useLibrary.getState();
    const { files, activeFileId } = library;
    if (!files[id]) throw new RequestError("not_supported", "This kind of file is switched off in Settings › Formats.");
    // The user's own window keeps its view: this one saves nothing.
    if (viewOfFile(library, id) !== "rendered") library.setFileViews({ [id]: "rendered" });
    const box = activeFileId === id ? documentBox(id) : null;
    if (box) return box;
    if (Date.now() > until) throw new RequestError("internal", "The file could not be shown, so its images could not be saved.");
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
}

export const imagesRequests: Handlers<ImagesWindowRequest> = {
  async "images.export"({ file, format, only }): Promise<DrawnImages> {
    const box = await shown(fileId(file));
    const { files, skipped } = await exportImages(box, { format, readPicture, ...(only.length && { only: only.map((o) => KIND_OF[o]) }) });
    const saved = files.length ? await bridge.saveImages(await bytesOf(files), file.relPath) : null;
    return {
      files: files.map((f, i) => ({ path: saved!.paths[i]!, kind: typeOf(f.kind) })),
      skipped: skipped.map((s) => ({ ...s, kind: typeOf(s.kind) })),
    };
  },
};

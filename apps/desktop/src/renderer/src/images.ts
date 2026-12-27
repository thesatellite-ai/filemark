import { setImageSaver, type ImageFile } from "@filemark/core";
import type { ImageBytes } from "../../shared/requests/images";
import { bridge } from "./bridge";

export const bytesOf = (files: readonly ImageFile[]): Promise<ImageBytes[]> =>
  Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) })));

/** Reads a picture on the web that the page itself may only show. */
export async function readPicture(src: string): Promise<Blob> {
  const { type, data } = await bridge.readPicture(src);
  return new Blob([data as Uint8Array<ArrayBuffer>], { type });
}

/** Images are written by the main process, where the user picks. */
export function saveImagesHere(): void {
  setImageSaver({
    ready: (to) => bridge.imagesReady(to),
    save: async (files, about) => (await bridge.saveImages(await bytesOf(files), about))?.where ?? null,
    copy: async (png) => bridge.copyImage(new Uint8Array(await (await png).arrayBuffer())),
    readPicture,
  });
}

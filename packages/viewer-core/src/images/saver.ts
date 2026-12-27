import { fileSlug } from "./names";
import type { ImageFile } from "./types";
import { zip } from "./zip";

/** Where images go. The app that shows the documents provides it. */
export interface ImageSaver {
  /** Asked right after the click, before anything is drawn. False: the app
   *  can't save or copy now and has said so itself. Left out: always possible. */
  ready?(to: "save" | "copy"): Promise<boolean>;
  /** Saves one image or several. `about` names them together, such as the
   *  document's name. Returns where they went, in a few words ("Pictures/plan-images"),
   *  or null when the reader cancelled. */
  save(files: readonly ImageFile[], about: string): Promise<string | null>;
  /** Puts a PNG on the clipboard. It is still being made when this is called:
   *  a browser only allows it right after the click. */
  copy(png: Promise<Blob>): Promise<void>;
  /** Reads a picture the page itself may not read. */
  readPicture?(src: string): Promise<Blob>;
}

/** Long enough for the browser to have started the download. */
const KEEP_LINK_MS = 60_000;

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), KEEP_LINK_MS);
}

/** Downloads as any web page can. Several files come as one .zip, so the
 *  browser neither asks for each nor blocks them. */
export const browserSaver: ImageSaver = {
  async save(files, about) {
    if (files.length === 1) {
      download(files[0]!.blob, files[0]!.name);
      return files[0]!.name;
    }
    const entries = await Promise.all(files.map(async (f) => ({ name: f.name, data: new Uint8Array(await f.blob.arrayBuffer()) })));
    const name = `${fileSlug(about) || "document"}-images.zip`;
    download(zip(entries, new Date()), name);
    return name;
  },
  async copy(png) {
    if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      png.catch(() => {});
      throw new Error("This page does not allow copying pictures. Save it as PNG instead.");
    }
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  },
};

let saver: ImageSaver | null = browserSaver;

/** Called by an app before it shows a document. Null: images can't be saved
 *  there, and the buttons for it are not shown. */
export function setImageSaver(next: ImageSaver | null): void {
  saver = next;
}

export const getImageSaver = (): ImageSaver | null => saver;

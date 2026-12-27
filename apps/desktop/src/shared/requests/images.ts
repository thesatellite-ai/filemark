import type { FileAddress } from "../contract";

/** Saving the diagrams, charts and pictures of a document as image files. */

export const IMAGE_FORMATS = ["png", "svg"] as const;
export type ImageFormat = (typeof IMAGE_FORMATS)[number];

/** What `--only` takes. "images" are the pictures in the document. */
export const IMAGE_CHOICES = ["diagrams", "charts", "images"] as const;
export type ImageChoice = (typeof IMAGE_CHOICES)[number];
export type ImageType = "diagram" | "chart" | "image";

export type ImagesRequest = {
  cmd: "export.images";
  path: string;
  /** The folder the files go in, made when it is not there. */
  out: string;
  /** For diagrams and charts; pictures keep the format they have. */
  format: ImageFormat;
  /** Empty: everything. */
  only: ImageChoice[];
  /** Write over files of the same name; else they get a number. */
  replace: boolean;
};

/** Asked of a window that nobody sees, which shows only this file. */
export type ImagesWindowRequest = { ask: "images.export"; file: FileAddress; format: ImageFormat; only: ImageChoice[] };

/** One image a window hands over to be written. */
export interface ImageBytes {
  name: string;
  data: Uint8Array;
}

export interface SkippedImage {
  name: string;
  kind: ImageType;
  reason: string;
}

/** The window's answer: what it handed over, under the names used on disk. */
export interface DrawnImages {
  files: { path: string; kind: ImageType }[];
  skipped: SkippedImage[];
}

export interface ExportedImages extends DrawnImages {
  /** The document. */
  path: string;
  folder: string;
}

/** Endings a page may write. Anything else, such as a script, is refused. */
export const IMAGE_ENDINGS: readonly string[] = ["png", "svg", "jpg", "jpeg", "jfif", "gif", "webp", "avif", "bmp", "ico", "tif", "tiff", "apng"];

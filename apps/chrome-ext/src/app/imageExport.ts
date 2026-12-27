import { exportImages, getImageSaver, type DrawingFormat, type ImageKind, type SkippedImage } from "@filemark/core";
import { create } from "zustand";
import { useLibrary } from "./store";

/** What the line at the bottom of the window says about saving images. */
interface ImageExportState {
  text: string | null;
  busy: boolean;
}

export const useImageExport = create<ImageExportState>(() => ({ text: null, busy: false }));

/** Named in the message; the rest is only counted. */
const SKIPPED_NAMED = 3;

const lib = useLibrary.getState;
const images = (n: number): string => (n === 1 ? "1 image" : `${n} images`);

/** The box of the shown document in the active pane; null when its page isn't drawn. */
export function documentBox(fileId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-fv-viewer-scroll] [data-fv-file="${CSS.escape(fileId)}"]:not([data-fv-raw])`);
}

export function skippedText(skipped: readonly SkippedImage[]): string {
  if (!skipped.length) return "";
  const named = skipped.slice(0, SKIPPED_NAMED).map((s) => `${s.name}: ${s.reason}`);
  const rest = skipped.length - named.length;
  return ` Skipped ${skipped.length}. ${named.join(" ")}${rest ? ` And ${rest} more.` : ""}`;
}

/** What to say when a document gave no file. */
export function nothingText(file: string, skipped: readonly SkippedImage[], only?: readonly ImageKind[]): string {
  if (skipped.length) return `No image could be saved.${skippedText(skipped)}`;
  const kinds = (only ?? ["diagram", "chart", "picture"]).map((k) => `${k}s`);
  const list = kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} or ${kinds.at(-1)}` : kinds[0];
  return `There are no ${list} in ${file}.`;
}

/** Saves every diagram, chart and picture of the shown document. */
export async function exportShownImages(format: DrawingFormat): Promise<void> {
  const say = (text: string | null, busy = false): void => useImageExport.setState({ text, busy });
  const saver = getImageSaver();
  const { activeFileId, files } = lib();
  const file = activeFileId ? files[activeFileId] : undefined;
  if (!saver || useImageExport.getState().busy) return;
  if (!file) return say("Open a file first.");
  const box = documentBox(file.id);
  if (!box) return say("Images are saved from the page as it is read. Switch from the source to the page first.");
  say("Drawing the images…", true);
  try {
    if (saver.ready && !(await saver.ready("save"))) return say(null);
    const { files: made, skipped } = await exportImages(box, {
      format,
      readPicture: saver.readPicture?.bind(saver),
      onProgress: (done, total) => total && say(`Drawing the images… ${done} of ${total}`, true),
    });
    if (!made.length) return say(nothingText(file.name, skipped));
    say(`Saving ${images(made.length)}…`, true);
    const where = await saver.save(made, file.name.replace(/\.[^.]+$/, ""));
    say(where === null ? null : `Saved ${images(made.length)} to ${where}.${skippedText(skipped)}`);
  } catch (error) {
    say(`Could not save the images: ${error instanceof Error ? error.message : String(error)}`);
  }
}

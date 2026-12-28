import { basename, extname } from "node:path";
import { IMAGE_CHOICES, IMAGE_FORMATS, type ExportedImages } from "../../shared/requests/images";
import { flag, option, options, toPath, UsageError } from "../args";
import { columns, plural, short } from "../render";
import type { CommandSpec, Typed } from "../spec";

/** One of the words, or an error that lists them. */
function oneOf<T extends string>(words: readonly T[], value: string, name: string): T {
  const word = words.find((w) => w === value);
  if (!word) throw new UsageError(`--${name} takes ${words.join(", ")}, not "${value}".`);
  return word;
}

const onlyOf = (typed: Typed) => [...new Set(options(typed, "only").flatMap((v) => v.split(",")).map((v) => oneOf(IMAGE_CHOICES, v.trim(), "only")))];

export const imagesCommands: CommandSpec[] = [
  {
    name: "export images",
    runs: "starts",
    withoutWindows: true,
    summary: "Save every diagram, chart and picture of a file as an image file",
    args: [{ name: "FILE", summary: "Path of a document. It does not have to be in a project." }],
    options: {
      out: { value: "DIR", summary: "Folder for the images, made when it is not there. Default: NAME-images in the folder you are in." },
      format: { value: "png|svg", summary: "For diagrams and charts. Default: png. Pictures keep the format they have." },
      only: { value: "KIND", many: true, summary: "Only diagrams, charts or images (the pictures in the file). Repeat it, or join with a comma." },
      replace: { summary: "Write over files of the same name. Without it they stay, and the new file gets a number." },
    },
    details: [
      "The app draws the file in a window that is never shown: open tabs, the clipboard and what you are reading stay as they are. When Filemark is not running, it starts without a window and ends again.",
      "It draws the file as it is on disk, without text that is not saved, in the theme set in Settings.",
      "Images are named after their title, else after the heading above them. Those in tabs, folds and far down the page are included. A picture the document shows is saved at any size; a picture of 32 × 32 pixels or less that the document does not name (an icon the page adds) is listed as skipped, and emoji are left out. One that can't be saved is listed as skipped and the rest goes on; the exit code stays 0.",
    ],
    output: "The path of each file written, then what was skipped and why. --json: {path, folder, files: [{path, kind (diagram, chart, image)}], skipped: [{name, kind, reason}]}; files is empty when the document has no images.",
    errors: ["There is no file at FILE, or Filemark does not show that kind of file.", "The folder can't be made or written."],
    examples: ["filemark export images docs/PLAN.md", "filemark export images docs/PLAN.md --out pictures --format svg --only diagrams,charts", "filemark export images docs/PLAN.md --replace --json"],
    request(typed) {
      const path = toPath(typed.args[0]!);
      const out = option(typed, "out");
      if (out === "") throw new UsageError("--out needs a folder.");
      return {
        cmd: "export.images",
        path,
        out: toPath(out ?? `${basename(path, extname(path))}-images`),
        format: oneOf(IMAGE_FORMATS, option(typed, "format") ?? "png", "format"),
        only: onlyOf(typed),
        replace: flag(typed, "replace"),
      };
    },
    render(r: ExportedImages) {
      const skipped = r.skipped.length ? [`Skipped ${r.skipped.length}:`, columns(r.skipped.map((s) => [`  ${s.name}`, s.reason]))] : [];
      if (!r.files.length && !skipped.length) return `No images to save in ${short(r.path)}.`;
      return [...r.files.map((f) => short(f.path)), `${plural(r.files.length, "image")} written${r.files.length ? ` to ${short(r.folder)}` : ""}`, ...skipped].join("\n");
    },
  },
];

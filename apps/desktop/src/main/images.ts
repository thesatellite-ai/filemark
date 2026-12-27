import { net } from "electron";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, sep } from "node:path";
import { IMAGE_ENDINGS, type ImageBytes } from "../shared/requests/images";
import { UserError } from "./errors";
import { isWebUrl } from "./navigation";
import { chooseFolders, chooseSaveFile } from "./screen";
import { heldBack } from "./ui/acting";
import type { AppState } from "./state";
import type { AppWindow } from "./windows";

/** In the shared shelf: where images were saved last. */
const FOLDER_KEY = "imagesFolder";

/** The command that saves images without a Mac box. */
const EXPORT = "filemark export images FILE --out FOLDER";

/** A page names a file, never a place, and only images. */
function checkedName(name: unknown): string {
  const ok = typeof name === "string" && name === basename(name) && !name.startsWith(".") && !/[\0/\\]/.test(name) && IMAGE_ENDINGS.includes(extname(name).slice(1).toLowerCase());
  if (!ok) throw new UserError("invalid", "This is not a name for an image.");
  return name;
}

async function writeOne(path: string, data: Uint8Array, replace: boolean): Promise<void> {
  try {
    await writeFile(path, data, { flag: replace ? "w" : "wx" });
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === "EEXIST") throw err;
    // No half image stays behind; a file that was there before is left as it is.
    if (!replace && code === "ENOSPC") await rm(path, { force: true });
    throw new UserError("disk", `Could not write ${path}: ${code === "ENOSPC" ? "the disk is full" : (err as Error).message}`);
  }
}

/** The paths written. A name that is taken gets a number, unless `replace`. */
export async function writeImages(dir: string, files: readonly ImageBytes[], replace: boolean): Promise<string[]> {
  const names = files.map((f) => checkedName(f.name));
  try {
    await mkdir(dir, { recursive: true });
  } catch (err) {
    throw new UserError("disk", `Could not make the folder ${dir}: ${(err as Error).message}`);
  }
  const written: string[] = [];
  for (const [i, { data }] of files.entries()) {
    const ending = extname(names[i]!);
    const stem = basename(names[i]!, ending);
    for (let n = 1; ; n++) {
      const path = join(dir, n === 1 ? names[i]! : `${stem}-${n}${ending}`);
      try {
        await writeOne(path, data, replace);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw err;
      }
      written.push(path);
      break;
    }
  }
  return written;
}

const short = (path: string): string => (path.startsWith(homedir() + sep) ? `~${path.slice(homedir().length)}` : path);

/** Said now: by the time the images are drawn, the action that asked is over. */
export const imagesReady = (to: unknown): boolean =>
  !heldBack(
    to === "copy"
      ? `The picture was not copied: the clipboard belongs to the person at the Mac. Use: ${EXPORT}`
      : `No image was saved: the Mac's box that asks where can't be used from the command line. Use: ${EXPORT}`,
  );

/** Asks the user where, then writes. */
export async function saveImages(state: AppState, win: AppWindow, files: ImageBytes[]): Promise<{ paths: string[]; where: string } | null> {
  if (!files.length) return null;
  const names = files.map((f) => checkedName(f.name));
  const shelf = state.shelf(null);
  const last = shelf.value[FOLDER_KEY];
  const start = typeof last === "string" ? last : undefined;
  const remember = (dir: string): void => {
    shelf.value[FOLDER_KEY] = dir;
    shelf.save();
  };
  if (files.length === 1) {
    const path = await chooseSaveFile({ defaultPath: start ? join(start, names[0]!) : names[0] }, win.browser);
    if (!path) return null;
    // The dialog asked before it gave the path of a file that is there.
    await writeOne(path, files[0]!.data, true);
    remember(dirname(path));
    return { paths: [path], where: short(path) };
  }
  const [dir] = await chooseFolders({ properties: ["openDirectory", "createDirectory"], buttonLabel: "Save here", message: `Choose a folder for ${files.length} images`, ...(start && { defaultPath: start }) }, win.browser);
  if (!dir) return null;
  const paths = await writeImages(dir, files, false);
  remember(dir);
  return { paths, where: short(dir) };
}

/** A picture from the web, for a page that may show it but not read it. */
export async function readPicture(url: unknown): Promise<{ type: string; data: Uint8Array }> {
  if (typeof url !== "string" || !/^https?:/i.test(url) || !isWebUrl(url)) throw new UserError("invalid", "Not a picture on the web.");
  const response = await net.fetch(url, { credentials: "omit" });
  const type = response.headers.get("content-type") ?? "";
  if (!response.ok || !type.startsWith("image/")) throw new UserError("not_found", "Its address did not give a picture.");
  return { type, data: new Uint8Array(await response.arrayBuffer()) };
}

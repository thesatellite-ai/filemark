// Host side of saving preview images: the webview sends the bytes, the reader
// picks where they go. One image: a save dialog. Several: a folder.

import * as vscode from "vscode";
import {
  MSG,
  type ImagesSavedMessage,
  type PictureReadMessage,
  type ReadPictureMessage,
  type SaveImagesMessage,
} from "../shared/messages";
import { filterFor, freeName, plainName } from "./imageNames";

/** Pictures larger than this are not read for the webview. */
const MAX_PICTURE_BYTES = 50 * 1024 * 1024;

async function existing(folder: vscode.Uri): Promise<Set<string>> {
  try {
    return new Set((await vscode.workspace.fs.readDirectory(folder)).map(([name]) => name));
  } catch {
    return new Set();
  }
}

async function save(msg: SaveImagesMessage, docDir: vscode.Uri): Promise<string | null> {
  const files = msg.files.map((f) => ({ name: plainName(f.name), bytes: Buffer.from(f.base64, "base64") }));
  if (files.length === 1) {
    const [file] = files;
    const target = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.joinPath(docDir, file.name),
      filters: filterFor(file.name),
      saveLabel: "Save image",
    });
    if (!target) return null;
    await vscode.workspace.fs.writeFile(target, file.bytes);
    return vscode.workspace.asRelativePath(target);
  }
  const [folder] =
    (await vscode.window.showOpenDialog({
      defaultUri: docDir,
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      openLabel: "Save images here",
      title: `Save ${files.length} images of ${msg.about}`,
    })) ?? [];
  if (!folder) return null;
  // Never over a file that is already there.
  const taken = await existing(folder);
  for (const file of files) {
    const name = freeName(file.name, taken);
    taken.add(name);
    await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(folder, name), file.bytes);
  }
  return vscode.workspace.asRelativePath(folder);
}

async function read(msg: ReadPictureMessage): Promise<PictureReadMessage> {
  const answer = { type: MSG.pictureRead, id: msg.id } as const;
  if (!/^https?:\/\//i.test(msg.src)) return { ...answer, error: "Only pictures on the web are read here." };
  try {
    const response = await fetch(msg.src, { credentials: "omit", redirect: "follow" });
    if (!response.ok) return { ...answer, error: `HTTP ${response.status}` };
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > MAX_PICTURE_BYTES) return { ...answer, error: "The picture is too large." };
    return { ...answer, mime: response.headers.get("content-type") ?? "", base64: bytes.toString("base64") };
  } catch (e) {
    return { ...answer, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Answers one image message from a preview. */
export async function handleImageMessage(
  msg: SaveImagesMessage | ReadPictureMessage,
  webview: vscode.Webview,
  docDir: vscode.Uri,
): Promise<void> {
  if (msg.type === MSG.readPicture) {
    await webview.postMessage(await read(msg));
    return;
  }
  const answer: ImagesSavedMessage = { type: MSG.imagesSaved, id: msg.id, where: null };
  try {
    answer.where = await save(msg, docDir);
  } catch (e) {
    answer.error = `Could not save: ${e instanceof Error ? e.message : String(e)}`;
  }
  await webview.postMessage(answer);
}

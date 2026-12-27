// Saving diagrams, charts and pictures from the preview. A webview can't
// download files, so the bytes go to the host, which asks the reader where to
// save them. Copying uses the webview's own clipboard, as in a browser.

import { browserSaver, setImageSaver, type ImageFile } from "@filemark/core";
import {
  MSG,
  type HostToWebview,
  type ImageData,
  type ImagesSavedMessage,
  type PictureReadMessage,
} from "../../shared/messages";
import { vscode } from "../vscodeApi";

/** Bytes per String.fromCharCode call: large enough to be quick, small enough
 *  for the call's argument limit. */
const CHUNK = 0x8000;

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(text);
}

export function fromBase64(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

type Answer = ImagesSavedMessage | PictureReadMessage;

let nextId = 1;
const waiting = new Map<number, (answer: Answer) => void>();

/** Sends a request to the host and waits for its answer with the same id. */
function ask(message: { type: string } & Record<string, unknown>): Promise<Answer> {
  const id = nextId++;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    vscode.postMessage({ ...message, id });
  });
}

function onAnswer(event: MessageEvent): void {
  const msg = event.data as HostToWebview;
  if (!msg || (msg.type !== MSG.imagesSaved && msg.type !== MSG.pictureRead)) return;
  const resolve = waiting.get(msg.id);
  waiting.delete(msg.id);
  resolve?.(msg);
}

const dataOf = async (file: ImageFile): Promise<ImageData> => ({
  name: file.name,
  base64: toBase64(new Uint8Array(await file.blob.arrayBuffer())),
});

/** Installs the saver; called once before the preview renders. */
export function saveImagesThroughHost(): void {
  window.addEventListener("message", onAnswer);
  setImageSaver({
    async save(files, about) {
      const answer = (await ask({ type: MSG.saveImages, files: await Promise.all(files.map(dataOf)), about })) as ImagesSavedMessage;
      if (answer.error) throw new Error(answer.error);
      return answer.where;
    },
    copy: (png) => browserSaver.copy(png),
    async readPicture(src) {
      const answer = (await ask({ type: MSG.readPicture, src })) as PictureReadMessage;
      if (answer.error || answer.base64 === undefined) throw new Error(answer.error ?? "Not read");
      return new Blob([fromBase64(answer.base64) as Uint8Array<ArrayBuffer>], { type: answer.mime ?? "" });
    },
  });
}

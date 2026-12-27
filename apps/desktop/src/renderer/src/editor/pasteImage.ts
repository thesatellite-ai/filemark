import type * as Api from "monaco-editor/editor";
import { useLibrary } from "@/app/store";
import { useWindow } from "../windowState";
import { addressOfId, edit } from "./docs";

/**
 * A pasted image is saved in an "assets" folder next to the document, under
 * a name with the date, and a link to it goes where the cursor is.
 */

const TYPES: Readonly<Record<string, string>> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg" };

function base64Of(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** A name not taken yet in that folder: paste-2026-12-26.png, then paste-2026-12-26-2.png. */
function freeName(folderId: string, dir: string, ext: string): string {
  const day = new Date().toISOString().slice(0, 10);
  const taken = new Set(Object.values(useLibrary.getState().files).filter((f) => f.folderId === folderId).map((f) => f.path.toLowerCase()));
  for (let n = 1; ; n++) {
    const name = `assets/paste-${day}${n === 1 ? "" : `-${n}`}.${ext}`;
    if (!taken.has((dir ? `${dir}/${name}` : name).toLowerCase())) return name;
  }
}

export async function pasteImage(editor: Api.editor.ICodeEditor, id: string, image: File): Promise<void> {
  const address = addressOfId(id);
  const ext = TYPES[image.type];
  if (!address || !ext) {
    useWindow.getState().notify("Only PNG, JPEG, GIF, WebP and SVG images can be pasted.");
    return;
  }
  const dir = address.relPath.includes("/") ? address.relPath.slice(0, address.relPath.lastIndexOf("/")) : "";
  const name = freeName(address.folderId, dir, ext);
  // Where the link goes is decided now, before the save takes its time.
  const at = editor.getSelection();
  try {
    const data = base64Of(new Uint8Array(await image.arrayBuffer()));
    await edit({ cmd: "create", parent: { folderId: address.folderId, relPath: dir }, name, kind: "file", data });
  } catch (err) {
    useWindow.getState().notify(`Could not save the pasted image: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  if (!at || !editor.getModel()) return;
  editor.pushUndoStop();
  editor.executeEdits("markdown", [{ range: at, text: `![](${name})`, forceMoveMarkers: true }]);
  editor.pushUndoStop();
}

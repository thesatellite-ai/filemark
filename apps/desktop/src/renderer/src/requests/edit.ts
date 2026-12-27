import { useLibrary } from "@/app/store";
import { fileId, type FileAddress } from "../../../shared/contract";
import type { EditWindowRequest, EntryPlace, SavedFiles } from "../../../shared/requests/edit";
import { canCloseWindow } from "../editor/closeGuard";
import { editWithPreview, saveFile, setEditingAtPlace } from "../editor/commands";
import { compareFiles, compareWithDisk } from "../editor/compare";
import { addressOfId, docOf, isUnsaved, openDoc, revert, useDocs } from "../editor/docs";
import { knowGoneFile } from "../library";
import { knowSettingsFile } from "../settingsFile";
import { isSettingsFile } from "../../../shared/settingsAddress";
import { activeSide } from "../split";
import { useWindow } from "../windowState";
import { RequestError, type Handlers } from "./handlers";

/** The window's file, or a clear answer why it has none. */
function known(file: FileAddress): string {
  // From the command line settings.jsonc may come before any tab showed it.
  if (isSettingsFile(file)) return knowSettingsFile();
  const id = fileId(file);
  // A file gone from disk while its unsaved text was kept is still the window's.
  if (isUnsaved(id) && knowGoneFile(file)) return id;
  if (!useLibrary.getState().files[id]) throw new RequestError("not_found", `The window does not show ${file.relPath}. Is its kind of file turned on? filemark settings list formats`);
  return id;
}

function placeOf(address: FileAddress): EntryPlace {
  const folder = useWindow.getState().project?.folders.find((f) => f.id === address.folderId);
  return { ...address, path: folder ? `${folder.path}/${address.relPath}` : address.relPath, kind: "file" };
}

export const editRequests: Handlers<EditWindowRequest> = {
  async "edit.open"({ file, on, preview }) {
    const id = known(file);
    await useLibrary.getState().openLocation(id, {});
    if (preview) await editWithPreview(id);
    else setEditingAtPlace(id, activeSide(), on);
    return null;
  },
  async "edit.save"({ file }): Promise<SavedFiles> {
    const ids = file ? [known(file)] : [...useDocs.getState().unsaved];
    const saved: EntryPlace[] = [];
    const conflicts: EntryPlace[] = [];
    for (const id of ids) {
      const address = addressOfId(id);
      if (!address) continue;
      ((await saveFile(id)) ? saved : conflicts).push(placeOf(address));
    }
    return { saved, conflicts };
  },
  async "edit.revert"({ file }) {
    await revert(known(file));
    return null;
  },
  async "edit.compare"({ file, with: other }) {
    const id = known(file);
    if (!other) {
      const model = await openDoc(id).catch(() => null);
      if (!model || docOf(id)?.disk === "gone") {
        const kept = isUnsaved(id) ? " Your unsaved text is kept: save it (⌘S, or filemark file save) to make the file again." : "";
        throw new RequestError("not_found", `${file.relPath} is not on disk any more, so there is no saved file to compare with.${kept}`);
      }
    }
    const shown = other ? await compareFiles(id, known(other)) : await compareWithDisk(id);
    if (!shown) throw new RequestError("invalid", "There is nothing to compare.");
    return null;
  },
  "edit.closing": () => canCloseWindow(),
};

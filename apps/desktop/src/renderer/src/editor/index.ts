import type { EditorParts } from "@/app/host";
import { useLibrary } from "@/app/store";
import { fileId, type FileChange } from "../../../shared/contract";
import type { EditResult } from "../../../shared/requests/edit";
import { SETTINGS_FILE_ADDRESS } from "../../../shared/settingsAddress";
import { useSplit } from "../split";
import { readAt } from "../unread";
import { isPreview, keepTab } from "../tabActions";
import { canCloseTabs } from "./closeGuard";
import { compareDiskChanged, comparedIds, sweepCompares, useUnsavedTabs, whenCompareCloses } from "./compare";
import { closeDoc, diskChanged, diskGone, keepAllNow, loadBackups, moved, onChange, openIds, scheduleAutoSave, useDocs, whenSaved } from "./docs";
import { EditorPane } from "./EditorPane";
import { EditorSettingsSection } from "./EditorSettings";
import { forgetFile } from "./editors";
import { keepEditingState, openTabIds, textOnlyIn, useEditingState } from "./editing";

/**
 * The editor as the shell sees it (the host's `editor` part), and what it
 * follows in the window: tabs closing, files changing on disk, the page
 * going away.
 */

export const editorParts: EditorParts = {
  useEditing(id, side) {
    const asText = useLibrary((s) => (id ? textOnlyIn(s.files, id) : false));
    const missing = useLibrary((s) => (id ? s.files[id]?.missing === true : false));
    const unsaved = useDocs((s) => (id ? s.unsaved.has(id) : false));
    const editing = useEditingState((s) => (id ? s.keys.has(`${side}\n${id}`) : false));
    // A file gone from disk with unsaved text shows that text, as its page can't be drawn.
    return id !== null && (asText || (missing && unsaved) || editing);
  },
  Editor: EditorPane,
  useUnsavedText: (id) => useDocs((s) => (id ? (s.shownText[id] ?? null) : null)),
  // Compare tabs too, whose file sides have unsaved text.
  useUnsaved: useUnsavedTabs,
  canClose: canCloseTabs,
  Settings: EditorSettingsSection,
};

/** A file no tab shows any more frees its text, unless it has unsaved text. */
function freeClosed(): void {
  // Compare tabs closed now let go of their texts a moment later, and this runs again.
  sweepCompares();
  const keep = new Set([...openTabIds(), ...comparedIds()]);
  for (const id of openIds()) {
    if (keep.has(id)) continue;
    closeDoc(id);
    forgetFile(id);
  }
}

/** Changes on disk that Filemark did not make itself. */
export function editorFilesChanged(changes: readonly FileChange[]): void {
  for (const change of changes) {
    if (change.own) continue;
    const id = fileId(change);
    if (change.type === "removed") diskGone(id);
    else void diskChanged(id);
    // A compare tab against the disk shows the disk's text now.
    void compareDiskChanged(id);
  }
}

/**
 * settings.jsonc is in no project folder, so no folder watcher tells of it:
 * main says when its text changed, and an open editor checks it like a file.
 */
export function editorSettingsFileChanged(): void {
  void diskChanged(fileId(SETTINGS_FILE_ADDRESS));
  void compareDiskChanged(fileId(SETTINGS_FILE_ADDRESS));
}

/** Renames, moves and trashing from the sidebar or the command line. */
export function editorFilesEdited(result: EditResult): void {
  for (const change of result.changes) {
    if (change.op === "moved") moved(fileId(change.from), fileId(change.to));
    else if (change.op === "trashed") diskGone(fileId(change.from));
  }
}

/** Starts the editor's part of a project window. */
export async function startEditor(): Promise<void> {
  await Promise.all([loadBackups(), keepEditingState()]);
  onChange((id) => scheduleAutoSave(id));
  // A save is no change to read.
  whenSaved((place, version) => readAt(fileId(place), version.mtimeMs));
  useLibrary.subscribe((now, before) => {
    if (now.openTabs !== before.openTabs) freeClosed();
  });
  useSplit.subscribe((now, before) => {
    if (now.split !== before.split) freeClosed();
  });
  whenCompareCloses(freeClosed);
  // An edited preview tab stays: the next click in the sidebar opens a new one.
  useDocs.subscribe((now, before) => {
    if (now.unsaved === before.unsaved) return;
    for (const id of now.unsaved) if (!before.unsaved.has(id) && isPreview(id)) keepTab(id);
  });
  // Typing of the last moment is kept before a reload or a close.
  window.addEventListener("pagehide", () => void keepAllNow());
}

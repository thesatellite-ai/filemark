import { noteFileMoved } from "@/app/notes";
import { useLibrary } from "@/app/store";
import { fileId, type FileAddress } from "../../shared/contract";
import { moveId, rekey, rekeyText, type AddressMove } from "../../shared/rekey";
import type { EditResult, EntryPlace } from "../../shared/requests/edit";
import { followClosedTabs } from "./closedTabs";
import { editorFilesEdited } from "./editor";
import { diskGone, moved, openIds, useDocs } from "./editor/docs";
import { useEditingState } from "./editor/editing";
import { followHistory } from "./history";
import { followMoves, followTrash } from "./library";
import { otherTabIds, useSplit } from "./split";
import { followTabUse } from "./TabSwitcher";
import { followUnread } from "./unread";

/**
 * A rename, move or trash made in Filemark (sidebar, keys, palette, command
 * line). The main process already moved what it stores; this window moves
 * what it holds: tabs in every pane and group, the active, pinned and preview
 * tab, scroll, closed tabs, history, stars, recent, read marks, editing state
 * and the editor's text, unsaved text included. Whether the watcher's
 * "removed" and "added" come before or after, a tab never shows its file as
 * gone in between.
 */

const addressOf = ({ folderId, relPath }: EntryPlace): FileAddress => ({ folderId, relPath });

/** Every id this window may hold: the library's, both panes' tabs and the editor's. */
function knownIds(): Set<string> {
  const { files, openTabs } = useLibrary.getState();
  const docs = useDocs.getState();
  return new Set([...Object.keys(files), ...openTabs, ...otherTabIds(), ...openIds(), ...docs.unsaved, ...Object.keys(docs.docs)]);
}

/** Files below a moved or trashed folder: the editor follows them one by one. */
function below(ids: Iterable<string>, folder: FileAddress): string[] {
  const prefix = `${fileId(folder)}/`;
  return [...ids].filter((id) => id.startsWith(prefix));
}

export function filesEdited(result: EditResult): void {
  const moves: AddressMove[] = result.changes.flatMap((ch) =>
    ch.op === "moved" ? [{ from: addressOf(ch.from), to: addressOf(ch.to), folder: ch.to.kind === "folder" }] : [],
  );
  const gone = result.changes.flatMap((ch) => (ch.op === "trashed" ? [ch.from] : []));
  const known = knownIds();
  const { activeFileId } = useLibrary.getState();
  if (activeFileId && moveId(activeFileId, moves) !== activeFileId) noteFileMoved(activeFileId, moveId(activeFileId, moves));
  if (moves.length) {
    followMoves(moves, () => {
      // The editor first: the tabs changing next would close a text it still holds by the old id.
      editorFilesEdited(result);
      for (const move of moves) if (move.folder) for (const id of below(known, move.from)) moved(id, moveId(id, moves));
      useEditingState.setState((s) => ({ keys: new Set([...s.keys].map((key) => rekeyText(key, moves))) }));
      const { split } = useSplit.getState();
      if (split) useSplit.setState({ split: rekey(split, moves) });
      followHistory(moves);
      followClosedTabs(moves);
      followTabUse(moves);
      followUnread(moves);
    });
  } else if (gone.length) editorFilesEdited(result);
  for (const place of gone) if (place.kind === "folder") for (const id of below(known, place)) diskGone(id);
  if (gone.length) followTrash(gone.map((place) => fileId(addressOf(place))));
}

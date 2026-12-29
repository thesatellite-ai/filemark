/** What a project window keeps in its storage shelf, which the main process
 *  also reads for the command line. */

/** Stars and tags: { [`${folderId}:${relPath}`]: { starred?, tags? } }. */
export const MARKS_KEY = "marks";
/** Names chosen for folders in the sidebar: { [folderId]: name }. */
export const LABELS_KEY = "folderLabels";
/** Recent files, newest first, as `${folderId}:${relPath}`. The extension's
 *  store calls it KEYS.recent; a test checks they are the same. */
export const RECENT_KEY = "lib:recent";
/** How each file is shown when not rendered: { [`${folderId}:${relPath}`]:
 *  "raw" | "github" }. The extension's store calls it KEYS.views; a test
 *  checks they are the same. */
export const VIEWS_KEY = "lib:views";
/** In the shared shelf: the line telling that ⌘P now goes to a file was
 *  shown. A new install starts with it set, as nothing moved for it. */
export const MOVED_KEY = "keysMovedSeen";
/** Which files were read: see shared/unread.ts. */
export const READ_KEY = "read";
/** Folders made in Filemark, as ids, kept in the sidebar while empty. */
export const KEPT_FOLDERS_KEY = "keptFolders";
/** The sidebar lists every file, not only documents: true or absent. */
export const SHOW_ALL_KEY = "showAllFiles";

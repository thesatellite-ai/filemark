/**
 * A document in a folder from GitHub can show pictures from other parts of its
 * repository. Windows ask for those under this id: the top of the copy the
 * folder is in. Main gives nothing but pictures for it.
 */
const PREFIX = "github:";

export const copyRootId = (folderId: string): string => PREFIX + folderId;

export const folderOfCopyRoot = (id: string): string | null => (id.startsWith(PREFIX) ? id.slice(PREFIX.length) : null);

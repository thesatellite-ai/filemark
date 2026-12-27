/** One file of a drop, with what the browser told us about where it came from. */
export interface DroppedFile {
  file: File;
  /** `file://` address, when the drag carried one. */
  sourceUrl?: string;
  handle: FileSystemFileHandle | null;
}

/**
 * Pairs each dropped file with its own handle and address.
 *
 * Names alone are not enough: two `README.md` from different folders would both
 * get the last handle and the first address, and so show the same text. When
 * there is one handle slot per file they are paired by place, else by name,
 * each handle and address being used once.
 *
 * @param files `dataTransfer.files`
 * @param handles one slot per dragged file or folder, null where none was given
 * @param uris the `file://` addresses the drag carried, in drag order
 */
export function pairDropped(
  files: File[],
  handles: Array<FileSystemHandle | null>,
  uris: string[],
): DroppedFile[] {
  const byPlace = handles.length === files.length;
  const freeHandles = [...handles];
  const freeUris = [...uris];
  return files.map((file, i) => {
    let at = byPlace && handles[i]?.name === file.name ? i : -1;
    if (at < 0) at = freeHandles.findIndex((h) => h?.name === file.name);
    const handle = at < 0 ? null : freeHandles[at]!;
    if (at >= 0) freeHandles[at] = null;
    const uriAt = freeUris.findIndex((uri) => lastPart(uri) === file.name);
    return {
      file,
      sourceUrl: uriAt < 0 ? undefined : freeUris.splice(uriAt, 1)[0],
      handle: handle?.kind === "file" ? (handle as FileSystemFileHandle) : null,
    };
  });
}

function lastPart(uri: string): string | null {
  try {
    return decodeURIComponent(new URL(uri).pathname.split("/").pop() ?? "");
  } catch {
    return null;
  }
}

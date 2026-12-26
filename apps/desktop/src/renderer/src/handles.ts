import { bridge } from "./bridge";

/**
 * The shell reads files through browser file handles. These look the same but
 * read through the bridge, so the viewer, search and images work unchanged.
 */

/** An <img> shows a blob only when its type is right, SVG above all. */
const IMAGE_TYPES: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

function fileHandle(folderId: string, relPath: string): FileSystemFileHandle {
  const name = relPath.slice(relPath.lastIndexOf("/") + 1);
  const type = IMAGE_TYPES[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "";
  const handle = {
    kind: "file" as const,
    name,
    async getFile(): Promise<File> {
      const bytes = await bridge.readFile({ folderId, relPath });
      return new File([bytes as Uint8Array<ArrayBuffer>], name, { type });
    },
  };
  return handle as unknown as FileSystemFileHandle;
}

export function dirHandle(folderId: string, name: string, prefix = ""): FileSystemDirectoryHandle {
  const handle = {
    kind: "directory" as const,
    name,
    getDirectoryHandle: async (child: string) => dirHandle(folderId, child, `${prefix}${child}/`),
    getFileHandle: async (child: string) => fileHandle(folderId, prefix + child),
  };
  return handle as unknown as FileSystemDirectoryHandle;
}

/** Makes a handle when asked, so it never has to follow changes on disk. */
export class FolderFileHandles extends Map<string, FileSystemFileHandle> {
  constructor(private readonly folderId: string) {
    super();
  }
  override get(fileId: string): FileSystemFileHandle {
    return fileHandle(this.folderId, fileId.slice(this.folderId.length + 1));
  }
}

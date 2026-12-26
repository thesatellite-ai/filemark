import { SUPPORTED_EXTS } from "./registry";
import { idbStorage } from "./adapters/idbStorage";
import { sessionHandles } from "./sessionHandles";
import { FSA_CACHE_MAX_BYTES } from "./fsaCache";
import type { LibraryFile, LibraryFolder } from "./store";

const HANDLE_KEY = (id: string) => `fsa:handle:${id}`;
const LOOSE_KEY = (fileId: string) => `fsa:loose:${fileId}`;

export function fileExt(name: string): string {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
}

/**
 * Directory names to skip during recursive folder walks. Blacklist instead
 * of "anything starting with `.`" so user-meaningful dotted dirs like
 * `.ai/`, `.docsi/`, `.cursor/`, `.claude/` get discovered. Listed dirs
 * are either build/cache output (giant + uninteresting), VCS internals,
 * or editor metadata.
 */
const NOISE_DIRS = new Set<string>([
  ".git",
  ".svn",
  ".hg",
  ".bzr",
  "node_modules",
  ".next",
  ".turbo",
  ".nuxt",
  ".svelte-kit",
  ".astro",
  ".cache",
  ".parcel-cache",
  ".pnpm-store",
  ".yarn",
  "dist",
  "build",
  "out",
  ".vercel",
  ".netlify",
  ".firebase",
  ".expo",
  ".gradle",
  ".idea",
  ".vscode-test",
  "DerivedData",
  ".DS_Store",
  "__pycache__",
  ".venv",
  ".tox",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  "target",
  "bin",
  "obj",
]);

export function isNoiseDir(name: string): boolean {
  return NOISE_DIRS.has(name);
}

export function isRenderable(name: string): boolean {
  return SUPPORTED_EXTS.includes(fileExt(name));
}

export async function readFileAsText(handle: FileSystemFileHandle): Promise<string> {
  const file = await handle.getFile();
  return await file.text();
}

export async function walkDirectory(
  dir: FileSystemDirectoryHandle,
  prefix = ""
): Promise<{ path: string; handle: FileSystemFileHandle }[]> {
  const out: { path: string; handle: FileSystemFileHandle }[] = [];
  for await (const entry of dir.values()) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.kind === "file") {
      if (isRenderable(entry.name)) out.push({ path, handle: entry });
    } else if (entry.kind === "directory") {
      if (isNoiseDir(entry.name)) continue;
      out.push(...(await walkDirectory(entry, path)));
    }
  }
  return out;
}

export async function saveDirHandle(
  id: string,
  handle: FileSystemDirectoryHandle
): Promise<void> {
  await idbStorage.set(HANDLE_KEY(id), handle);
}

export async function loadDirHandle(
  id: string
): Promise<FileSystemDirectoryHandle | null> {
  return (await idbStorage.get<FileSystemDirectoryHandle>(HANDLE_KEY(id))) ?? null;
}

export async function saveLooseFileHandle(
  fileId: string,
  handle: FileSystemFileHandle
): Promise<void> {
  await idbStorage.set(LOOSE_KEY(fileId), handle);
}

export async function loadLooseFileHandle(
  fileId: string
): Promise<FileSystemFileHandle | null> {
  return (
    (await idbStorage.get<FileSystemFileHandle>(LOOSE_KEY(fileId))) ?? null
  );
}

export async function deleteLooseFileHandle(fileId: string): Promise<void> {
  await idbStorage.delete(LOOSE_KEY(fileId));
}

export async function queryPermissionState(
  handle: FileSystemHandle,
  mode: "read" | "readwrite" = "read"
): Promise<"granted" | "prompt" | "denied" | "unknown"> {
  // @ts-expect-error non-standard still
  const q = await handle.queryPermission?.({ mode });
  return (q as "granted" | "prompt" | "denied" | undefined) ?? "unknown";
}

export async function ensurePermission(
  handle: FileSystemHandle,
  mode: "read" | "readwrite" = "read"
): Promise<boolean> {
  const q = await queryPermissionState(handle, mode);
  if (q === "granted") return true;
  // @ts-expect-error non-standard still
  const r = await handle.requestPermission?.({ mode });
  return r === "granted";
}

/**
 * Walk a restored directory handle and build the session file-handle map keyed
 * `${folderId}:${relPath}` — the exact key shape `sessionHandles.getFile()`
 * looks up and the Viewer resolves a file's live handle by.
 *
 * Why it returns `null` instead of throwing on failure: the handle is restored
 * from IndexedDB and may point at a folder the user has since **deleted, moved,
 * or renamed** on disk. In that case Chrome throws a DOMException
 * (`NotFoundError` — "A requested file or directory could not be found…") the
 * moment we iterate `dir.values()` inside walkDirectory. Both callers
 * (`trySilentRestore` on boot, `restoreFolder` on explicit Reconnect) treat an
 * unreachable folder identically — as "no live handles" — so the throw is
 * collapsed to `null` here at the single shared site.
 *
 * The bug this fixes: `trySilentRestore` ran inside an unguarded `Promise.all`
 * in the boot sequence. When one saved folder had moved on disk, the raw throw
 * became an **uncaught promise rejection** — surfacing to users as a scary
 * "NotFoundError" overlay the instant they opened a file whose folder was gone,
 * and aborting silent restore for every OTHER (still-valid) folder in the map.
 */
export async function buildFolderHandleMap(
  folderId: string,
  handle: FileSystemDirectoryHandle,
): Promise<Map<string, FileSystemFileHandle> | null> {
  try {
    const entries = await walkDirectory(handle);
    const fileHandles = new Map<string, FileSystemFileHandle>();
    for (const e of entries) {
      fileHandles.set(`${folderId}:${e.path}`, e.handle);
    }
    return fileHandles;
  } catch {
    // Deleted / moved / renamed on disk since the handle was persisted — the
    // folder is simply offline until the user re-picks it. Never rethrow.
    return null;
  }
}

/**
 * Try silently (no user gesture) to bring a saved folder back online. If the
 * underlying permission is already "granted" (Chrome's persisted-permission
 * behavior will often return this for handles stored in IndexedDB within the
 * same origin), we walk the directory and register live handles without any
 * user interaction. Returns null if a user gesture is required OR the folder is
 * no longer reachable on disk (see buildFolderHandleMap) — so this never throws.
 */
export async function trySilentRestore(folder: LibraryFolder): Promise<{
  handle: FileSystemDirectoryHandle;
  fileHandles: Map<string, FileSystemFileHandle>;
} | null> {
  const handle = await loadDirHandle(folder.handleId);
  if (!handle) return null;
  const state = await queryPermissionState(handle, "read");
  if (state !== "granted") return null;
  const fileHandles = await buildFolderHandleMap(folder.id, handle);
  if (!fileHandles) return null;
  return { handle, fileHandles };
}

/**
 * Build a full FSA-style `LibraryFolder` + `LibraryFile[]` + session
 * file-handle map from an already-obtained `FileSystemDirectoryHandle`.
 * The handle is persisted to IDB so it survives reloads. Used by both
 * `pickFolder()` (via the user's Open Folder button) and by the
 * drop-zone, when a dragged folder exposes `getAsFileSystemHandle()`.
 */
export async function folderFromHandle(
  handle: FileSystemDirectoryHandle,
): Promise<{
  folder: LibraryFolder;
  files: LibraryFile[];
  fileHandles: Map<string, FileSystemFileHandle>;
}> {
  const id = crypto.randomUUID();
  await saveDirHandle(id, handle);

  const entries = await walkDirectory(handle);
  const files: LibraryFile[] = [];
  const fileHandles = new Map<string, FileSystemFileHandle>();
  for (const e of entries) {
    const fid = `${id}:${e.path}`;
    const name = e.path.split("/").pop() ?? e.path;
    // Prefetch + cache each file's text at scan time so the folder renders
    // OFFLINE after a reload. Chrome resets FSA permission to "prompt" on
    // every page load; without a cached copy the Viewer can't show folder
    // files until the user re-grants access (the "reconnect on every reload"
    // bug). Oversized/unreadable files are skipped and just open live.
    let content: string | undefined;
    let size = 0;
    try {
      const file = await e.handle.getFile();
      size = file.size;
      if (file.size <= FSA_CACHE_MAX_BYTES) content = await file.text();
    } catch {
      /* unreadable at scan — leave uncached; handle is still registered */
    }
    files.push({
      id: fid,
      name,
      ext: fileExt(name),
      path: e.path,
      folderId: id,
      size,
      ...(content !== undefined && { content }),
    });
    fileHandles.set(fid, e.handle);
  }

  const folder: LibraryFolder = {
    id,
    name: handle.name,
    handle,
    fileHandles,
    handleId: id,
    addedAt: Date.now(),
    kind: "fsa",
  };
  return { folder, files, fileHandles };
}

export async function pickFolder(): Promise<{
  folder: LibraryFolder;
  files: LibraryFile[];
  fileHandles: Map<string, FileSystemFileHandle>;
} | null> {
  // @ts-expect-error showDirectoryPicker typed in recent TS libs
  const handle: FileSystemDirectoryHandle = await window.showDirectoryPicker({
    mode: "read",
  });
  return folderFromHandle(handle);
}

export async function restoreFolder(folder: LibraryFolder): Promise<{
  handle: FileSystemDirectoryHandle;
  fileHandles: Map<string, FileSystemFileHandle>;
} | null> {
  const handle = await loadDirHandle(folder.handleId);
  if (!handle) return null;
  const granted = await ensurePermission(handle, "read");
  if (!granted) return null;
  const fileHandles = await buildFolderHandleMap(folder.id, handle);
  if (!fileHandles) return null;
  return { handle, fileHandles };
}

/**
 * Read the current bytes of a library file from the freshest available
 * source. Mirrors Viewer.tsx's load() priority:
 *   1. FSA folder file handle (if folderId + sessionHandles entry)
 *   2. Loose single-file FSA handle (if no folderId)
 *   3. file:// sourceUrl fetch (intercepted files)
 *   4. cached `file.content` (drops without a handle)
 * Returns null if nothing is reachable. Used by callers outside the
 * Viewer (FileActions copy / share) that need the live document text.
 */
export async function readFileContent(
  file: LibraryFile
): Promise<string | null> {
  if (file.folderId) {
    const handle = sessionHandles.getFile(file.folderId, file.id);
    if (handle) {
      try {
        return await readFileAsText(handle);
      } catch {
        /* fall through to other paths */
      }
    }
  }
  if (!file.folderId) {
    const looseHandle = sessionHandles.getLoose(file.id);
    if (looseHandle) {
      try {
        return await readFileAsText(looseHandle);
      } catch {
        /* fall through */
      }
    }
  }
  if (file.sourceUrl && file.sourceUrl.startsWith("file://")) {
    try {
      const r = await fetch(file.sourceUrl);
      if (r.ok) return await r.text();
    } catch {
      /* fall through */
    }
  }
  return file.content ?? null;
}

export async function readDroppedFile(
  file: File,
  sourceUrl?: string,
  handle?: FileSystemFileHandle | null
): Promise<LibraryFile & { content: string }> {
  const content = await file.text();
  const id = sourceUrl ? `intercept:${sourceUrl}` : `drop:${crypto.randomUUID()}`;
  // If the drop event resolved a FileSystemFileHandle for this loose file,
  // persist it to IDB so the Viewer can re-read live bytes after a page
  // reload (silently if Chrome still considers the permission granted).
  if (handle) {
    try {
      await saveLooseFileHandle(id, handle);
    } catch {
      /* persistence is best-effort; cached content keeps the file viewable */
    }
  }
  return {
    id,
    name: file.name,
    ext: fileExt(file.name),
    path: sourceUrl ? decodeURIComponent(new URL(sourceUrl).pathname.split("/").pop() ?? file.name) : file.name,
    folderId: null,
    size: file.size,
    content,
    sourceUrl,
  };
}

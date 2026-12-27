/**
 * Saves Filemark made itself. The watcher reports them like any change; a
 * window that sees one of these does not reload the text it just saved.
 */
const own = new Map<string, { size: number; mtimeMs: number }>();
const KEPT = 200;

export function noteOwnWrite(path: string, size: number, mtimeMs: number): void {
  own.delete(path);
  own.set(path, { size, mtimeMs });
  if (own.size > KEPT) own.delete(own.keys().next().value!);
}

/** The file on disk is still what Filemark wrote. */
export function isOwnWrite(path: string, size: number, mtimeMs: number): boolean {
  const w = own.get(path);
  return w !== undefined && w.size === size && w.mtimeMs === mtimeMs;
}

/**
 * Paths Filemark moved or trashed a moment ago. The watcher reports their
 * removal and appearance too; marked as its own, a window that already
 * followed the move from `files-edited` neither shows the file as gone nor
 * reads it again. A folder covers everything below it.
 */
const moved = new Map<string, number>();
const MOVED_MS = 10_000;

export function noteOwnMove(...paths: string[]): void {
  const now = Date.now();
  for (const [path, at] of moved) if (now - at > MOVED_MS) moved.delete(path);
  for (const path of paths) moved.set(path, now);
}

export function isOwnMove(path: string): boolean {
  const now = Date.now();
  for (let at = path; ; ) {
    const when = moved.get(at);
    if (when !== undefined && now - when <= MOVED_MS) return true;
    const up = at.slice(0, at.lastIndexOf("/"));
    if (!up || up === at) return false;
    at = up;
  }
}

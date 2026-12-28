// ─────────────────────────────────────────────────────────────────────────
// Task index — host-side cross-file task cache.
//
// Central store for the TaskPanel side-panel (Phase 4). Keeps a parsed
// Task[] per opened file, keyed by file id. Value is a cache cell holding:
//
//   - contentHash: cheap FNV-1a over the content string
//   - tasks:       parsed Task[] from @filemark/tasks' extractTasks
//   - fileName:    display-friendly name for file badges in the panel
//   - filePath:    source path — passed into extractTasks so each task
//                  carries file origin in its own `.file` field
//
// Data flow:
//
//   Viewer loads file content → taskIndex.indexFile(id, content, name, path)
//     (idempotent via content-hash check; re-parses only on change)
//   TaskPanel reads taskIndex.allTasks() and applies its own filter/group
//
// Rationale for a Zustand store vs a React context:
//
//   - The index is written from Viewer but consumed from TaskPanel. They
//     live in different branches of the tree, so a context high enough to
//     cover both would need to live in Shell — fine in theory but
//     complicates prop plumbing.
//
//   - Zustand's selective subscription is a perf win when hundreds of
//     files are cached. Only re-renders components whose selector output
//     changed.
//
//   - Matches the existing pattern for `useLibrary` and `useSettings`;
//     consistent with the rest of the app.
//
// Who fills it: the Viewer adds every file that is opened. The desktop app
// also adds all files of the project while the panel is open.
// ─────────────────────────────────────────────────────────────────────────

import { textHash } from "./textHash";
import { create } from "zustand";
import { extractTasks, type Task } from "@filemark/tasks";
import { extractFrontmatter, frontmatterLineOffset, readTasksOffPage, TASKS_OFF_PAGE_FROM_CHARS } from "@filemark/mdx";

export interface CacheCell {
  /** FNV-1a hash of the file content string. */
  hash: string;
  /** Their `line` counts from the end of the frontmatter. */
  tasks: Task[];
  /** Add to a task's `line` for its line in the file. */
  lineOffset: number;
  fileName: string;
  filePath: string;
  /** Epoch milliseconds — lets the panel show "re-parsed X minutes ago". */
  parsedAt: number;
}

interface TaskIndexState {
  /** fileId → cache cell. Insertion order preserved for deterministic iteration. */
  index: Record<string, CacheCell>;

  /** Set while a host reads a whole project (see `applyCells`). */
  progress: { done: number; total: number } | null;

  /** Changes many files at once, for hosts that index files nobody opened.
   *  A single update, because each one copies the index and redraws the panel. */
  applyCells(cells: Map<string, CacheCell>, removed?: Iterable<string>): void;

  /**
   * Index (or re-index on content change) a file's tasks. The hash check
   * makes repeated calls with unchanged content cheap — a no-op when the
   * content hasn't actually changed.
   */
  indexFile(
    fileId: string,
    content: string,
    fileName: string,
    filePath: string
  ): void;

  /** Remove a file from the index — called when the file is removed from the library. */
  removeFile(fileId: string): void;

  /** Wipe the entire cache — used during clearAll or library reset. */
  clearAll(): void;

  /** Flat, union-across-all-files Task[]. Re-computed from the store on each call — cheap. */
  allTasks(): Task[];

  /** Tasks in a specific file, or empty array when not indexed. */
  tasksFor(fileId: string): Task[];
}

/** Finds the tasks of one file. */
export function readTasks(content: string, fileName: string, filePath: string): CacheCell {
  // Strip frontmatter BEFORE calling extractTasks so task.line values are
  // body-relative — matching what @filemark/mdx's MDXViewer produces (it
  // parses the frontmatter-stripped body) and what react-markdown reports on
  // each <li>'s data-fv-task-line attribute. Panel click → openTaskLocation
  // → querySelector([data-fv-task-line=N]) relies on this exact agreement.
  // We use MDXViewer's OWN extractFrontmatter (not a local copy) so the two
  // can't diverge — notably on invalid-YAML fences, which a naive line strip
  // would remove but MDXViewer keeps.
  const { body } = extractFrontmatter(content);
  let tasks: Task[] = [];
  try {
    tasks = extractTasks(body, { file: filePath });
  } catch {
    // Parser shouldn't throw, but belt-and-suspenders — keep the cell
    // with an empty task list rather than crashing the panel.
  }
  const lineOffset = body === content ? 0 : frontmatterLineOffset(content);
  return { hash: textHash(content), tasks, lineOffset, fileName, filePath, parsedAt: Date.now() };
}

/** As readTasks; a long file's tasks are found in a worker, so the page does
 *  not stop for them (a file with tens of thousands of tasks: about a second). */
export async function readTasksLater(content: string, fileName: string, filePath: string): Promise<CacheCell> {
  if (content.length < TASKS_OFF_PAGE_FROM_CHARS) return readTasks(content, fileName, filePath);
  const { body } = extractFrontmatter(content);
  const tasks = await readTasksOffPage(body, filePath).catch((): Task[] => []);
  const lineOffset = body === content ? 0 : frontmatterLineOffset(content);
  return { hash: textHash(content), tasks, lineOffset, fileName, filePath, parsedAt: Date.now() };
}

/** The text each file's tasks are being found for, newest only. */
const reading = new Map<string, string>();

export const useTaskIndex = create<TaskIndexState>((set, get) => ({
  index: {},

  progress: null,

  indexFile(fileId, content, fileName, filePath) {
    // No-op when content hasn't changed — protects against useEffect
    // double-fires and auto-refresh ticks with identical bytes.
    const hash = textHash(content);
    if (get().index[fileId]?.hash === hash || reading.get(fileId) === hash) return;
    // A file under the limit is read at once, as before: same tasks, same
    // timing. A long file read still on its way for an older text is dropped.
    if (content.length < TASKS_OFF_PAGE_FROM_CHARS) {
      reading.delete(fileId);
      get().applyCells(new Map([[fileId, readTasks(content, fileName, filePath)]]));
      return;
    }
    reading.set(fileId, hash);
    void readTasksLater(content, fileName, filePath).then((cell) => {
      // A newer text of the file came in the meantime: its tasks win.
      if (reading.get(fileId) !== hash) return;
      reading.delete(fileId);
      get().applyCells(new Map([[fileId, cell]]));
    });
  },

  applyCells(cells, removed = []) {
    const index = { ...get().index };
    for (const id of removed) delete index[id];
    for (const [id, cell] of cells) if (index[id]?.hash !== cell.hash) index[id] = cell;
    set({ index });
  },

  removeFile(fileId) {
    set((s) => {
      if (!(fileId in s.index)) return s;
      const next = { ...s.index };
      delete next[fileId];
      return { index: next };
    });
  },

  clearAll() {
    set({ index: {}, progress: null });
  },

  allTasks() {
    const { index } = get();
    const out: Task[] = [];
    for (const fileId in index) {
      for (const t of index[fileId].tasks) out.push(t);
    }
    return out;
  },

  tasksFor(fileId) {
    return get().index[fileId]?.tasks ?? [];
  },
}));

/**
 * Flatten a {fileId→cell} record into a Task[] via zustand selector.
 * Exported so TaskPanel can subscribe reactively — the hook returns a
 * new array when any file's tasks change, which triggers re-render.
 */
export function selectAllTasks(s: TaskIndexState): Task[] {
  const out: Task[] = [];
  for (const fileId in s.index) {
    for (const t of s.index[fileId].tasks) out.push(t);
  }
  return out;
}

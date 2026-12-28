import { fileExt } from "@/app/fs";
import { useLibrary } from "@/app/store";
import { readTasksLater, useTaskIndex, type CacheCell } from "@/app/taskIndex";
import { TASK_EXTS } from "@/app/taskViews";
import type { FileEntry } from "../../shared/contract";
import { MAX_READ_BYTES } from "../../shared/readLimit";
import { bridge } from "./bridge";
import { fileId, filesOnDisk } from "./library";

/**
 * Fills the task panel with the tasks of the whole project, not only of the
 * files that were opened. Runs while the panel is open, and reads only files
 * whose size or time changed since it last looked.
 */

/** Each reply is its own event, so clicks and keys get their turn in between. */
const READ_AT_ONCE = 8;
/** How often the panel shows what was found so far. */
const SHOW_EVERY_MS = 700;

const stamps = new Map<string, string>();
const decoder = new TextDecoder();
let running = false;
let again = false;

export function keepTasksIndexed(): void {
  useLibrary.subscribe((now, before) => {
    if (now.files !== before.files || now.tasksOpen !== before.tasksOpen) void update();
  });
  void update();
}

async function update(): Promise<void> {
  if (!useLibrary.getState().tasksOpen) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      await readChanged();
    } while (again);
  } finally {
    running = false;
    useTaskIndex.setState({ progress: null });
  }
}

async function readChanged(): Promise<void> {
  const { files } = useLibrary.getState();
  const { index, applyCells } = useTaskIndex.getState();
  const present = new Set<string>();
  const queue: { id: string; entry: FileEntry; stamp: string }[] = [];
  for (const entry of filesOnDisk()) {
    const id = fileId(entry);
    // The library leaves out formats that are switched off.
    if (!files[id] || !TASK_EXTS.has(fileExt(entry.name)) || entry.size > MAX_READ_BYTES) continue;
    present.add(id);
    const stamp = `${entry.size}:${entry.mtimeMs}`;
    if (stamps.get(id) !== stamp) queue.push({ id, entry, stamp });
  }
  const removed = new Set([...stamps.keys(), ...Object.keys(index)].filter((id) => !present.has(id)));
  for (const id of removed) stamps.delete(id);
  if (queue.length === 0 && removed.size === 0) return;

  const total = queue.length;
  let done = 0;
  let next = 0;
  let found = new Map<string, CacheCell>();
  let shownAt = performance.now();
  const show = (): void => {
    applyCells(found, removed);
    found = new Map();
    removed.clear();
    shownAt = performance.now();
  };
  const worker = async (): Promise<void> => {
    for (let item = queue[next++]; item; item = queue[next++]) {
      const { id, entry, stamp } = item;
      try {
        const text = decoder.decode(await bridge.readFile({ folderId: entry.folderId, relPath: entry.relPath }));
        found.set(id, await readTasksLater(text, entry.name, entry.relPath));
      } catch {
        removed.add(id); // gone or not readable; it is tried again when it changes
      }
      stamps.set(id, stamp);
      done++;
      if (performance.now() - shownAt < SHOW_EVERY_MS) continue;
      show();
      useTaskIndex.setState({ progress: { done, total } });
    }
  };
  if (total > READ_AT_ONCE) useTaskIndex.setState({ progress: { done, total } });
  await Promise.all(Array.from({ length: READ_AT_ONCE }, worker));
  show();
}

import { extractTasks, filterTasks, parseFilter, parseSortSpec, sortTasks, type Task } from "@filemark/tasks/pure";
import { extractFrontmatter, frontmatterLineOffset } from "../../../../packages/mdx-viewer/src/frontmatterParse";
import { TASK_SORT } from "../../../chrome-ext/src/app/taskViews";
import { UserError } from "./errors";

/**
 * The tasks of a project's documents, found, filtered and sorted the way the
 * window's task panel does it, so both give the same answer.
 */

/** What `filemark tasks` prints for each task. */
export interface FoundTask {
  path: string;
  /** In the file, from 1. */
  line: number;
  status: Task["status"];
  text: string;
  priority: string | null;
  due: string | null;
  owners: string[];
  tags: string[];
  project: string | null;
  id: string;
}

export interface TaskSource {
  /** Shown to the user. */
  path: string;
  /** Inside its folder; the panel gives tasks this as their file. */
  relPath: string;
  text: string;
}

/** The tasks of one file, read once. */
export interface FileTasks {
  path: string;
  tasks: { task: Task; line: number }[];
}

/** The words `--sort` knows (see sortTasks). */
export const SORT_KEYS = ["status", "priority", "due", "start", "created", "completed", "estimate", "percent", "text", "owner", "project", "file", "line"];

/** A wrong word is an error, not an empty or unsorted list. */
export function checkTaskQuery(filter: string | undefined, sort: string | undefined): void {
  if (filter !== undefined && filter.trim() && !parseFilter(filter)) {
    throw new UserError("invalid", `The filter "${filter}" can't be read. Examples: is:open, is:overdue, owner=alice, priority<=p1, tag=area/work`);
  }
  for (const { key } of sort === undefined ? [] : parseSortSpec(sort)) {
    if (!SORT_KEYS.includes(key)) throw new UserError("invalid", `Can't sort by "${key}". Use: ${SORT_KEYS.join(", ")}, each with :asc or :desc.`);
  }
}

/** Tasks of one document, with lines counted in the whole file. As in the
 *  extension's task index, front matter is left out first. */
export function tasksIn(source: TaskSource): FileTasks {
  const { body } = extractFrontmatter(source.text);
  const offset = body === source.text ? 0 : frontmatterLineOffset(source.text);
  try {
    return { path: source.path, tasks: extractTasks(body, { file: source.relPath }).map((task) => ({ task, line: (task.line ?? 0) + offset })) };
  } catch {
    return { path: source.path, tasks: [] }; // as in the panel: one bad file does not hide the others
  }
}

/** A file to read tasks from, and what tells whether it changed. */
export interface TaskFile {
  path: string;
  relPath: string;
  stamp: string;
}

/** Files read between two breaks, so the app keeps answering windows. */
const FILES_PER_TURN = 50;

/**
 * Each project's files with their tasks, read again only when a file changed.
 * A second `filemark tasks` over 5,000 files then reads nothing.
 */
export class TaskCache {
  private projects = new Map<string, Map<string, { stamp: string; tasks: FileTasks }>>();

  async read(projectId: string, files: TaskFile[], readText: (path: string) => Promise<string>): Promise<FileTasks[]> {
    const before = this.projects.get(projectId);
    // Only the files listed now are kept, so removed files don't pile up.
    const now = new Map<string, { stamp: string; tasks: FileTasks }>();
    for (let i = 0; i < files.length; i += FILES_PER_TURN) {
      await Promise.all(
        files.slice(i, i + FILES_PER_TURN).map(async (f) => {
          const known = before?.get(f.path);
          const tasks = known?.stamp === f.stamp ? known.tasks : tasksIn({ path: f.path, relPath: f.relPath, text: await readText(f.path) });
          now.set(f.path, { stamp: f.stamp, tasks });
        }),
      );
      await new Promise((resolve) => setImmediate(resolve));
    }
    this.projects.set(projectId, now);
    return files.map((f) => now.get(f.path)!.tasks);
  }
}

/** Filters the whole project, so "is:blocked" sees every task it depends on,
 *  and only then keeps the files asked for. */
export function findTasks(files: FileTasks[], opts: { filter?: string; sort?: string; only?: (path: string) => boolean }): FoundTask[] {
  checkTaskQuery(opts.filter, opts.sort);
  const where = new Map<Task, { path: string; line: number }>();
  for (const file of files) for (const { task, line } of file.tasks) where.set(task, { path: file.path, line });
  const sorted = sortTasks([...where.keys()], opts.sort ?? TASK_SORT);
  const shown = opts.filter?.trim() ? filterTasks(sorted, opts.filter) : sorted;
  return shown.flatMap((task) => {
    const { path, line } = where.get(task)!;
    if (opts.only && !opts.only(path)) return [];
    return [
      {
        path,
        line,
        status: task.status,
        text: task.text,
        priority: task.priority ?? null,
        due: task.due ? (task.due.iso ?? task.due.keyword ?? task.due.start ?? null) : null,
        owners: task.owners,
        tags: task.tags,
        project: task.project ?? null,
        id: task.stableId ?? task.id,
      },
    ];
  });
}

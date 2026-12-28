/**
 * Starts a reading worker (read.worker.ts) for one document. Started like the
 * highlight worker (see shiki.ts): by URL, or from a fetched Blob where the
 * page and its assets have different origins (VS Code).
 *
 * Each read has its own worker, ended when the last section has come back or
 * the read is no longer wanted (another version of the file, the tab closed).
 * So a stale read never holds up a new one, and the memory the worker used
 * for the whole document is given back.
 */
import { extractTasks, type Task } from "@filemark/tasks/pure";
import { WORKER_READY, type ReadAnswer, type ReadRequest, type TasksAnswer, type TasksRequest } from "./readProtocol";

let blobUrl: Promise<string> | null = null;

function start(): Promise<Worker> {
  const url = new URL("./read.worker.js", import.meta.url);
  if (!blobUrl) {
    try {
      return Promise.resolve(new Worker(url));
    } catch {
      blobUrl = fetch(url).then(async (r) => {
        if (!r.ok) throw new Error(`worker fetch ${r.status}`);
        return URL.createObjectURL(new Blob([await r.text()], { type: "text/javascript" }));
      });
    }
  }
  return blobUrl.then((u) => new Worker(u));
}

/** How long a worker may take to say it runs (WORKER_READY). A page's rules
 *  can block a worker with no error the page sees: without this the read would
 *  wait forever and the document would stay cut after its first part. */
const READY_MS = 10_000;

/** A started worker, once it has said it runs; rejects when it cannot. */
function ready(): Promise<Worker> {
  return start().then(
    (w) =>
      new Promise<Worker>((resolve, reject) => {
        const fail = (why: string): void => {
          clearTimeout(timer);
          w.terminate();
          reject(new Error(why));
        };
        const timer = setTimeout(() => fail("the reading worker did not start"), READY_MS);
        w.onmessage = (e: MessageEvent) => {
          if ((e.data as { kind?: string })?.kind !== WORKER_READY.kind) return;
          clearTimeout(timer);
          w.onmessage = null;
          w.onerror = null;
          resolve(w);
        };
        w.onerror = (e) => fail(e.message || "the reading worker stopped");
      }),
  );
}

/** Reads `q` on the page itself: when no worker can be used. Slower, and the
 *  page stops while it reads, but nothing of the document is missing. */
function readHere(q: Omit<ReadRequest, "id">, on: (a: ReadAnswer) => void, stopped: () => boolean): void {
  void import("./readSections").then(
    ({ findText, readSections }) =>
      setTimeout(() => {
        if (stopped()) return;
        try {
          const at = performance.now();
          const { sections, headings, groups } = readSections(q);
          on({ id: 1, kind: "plan", sections, headings, ms: performance.now() - at });
          groups.forEach((nodes, index) => !stopped() && on({ id: 1, kind: "section", index, nodes, text: findText(nodes) }));
        } catch (err) {
          on({ id: 1, kind: "error", message: String(err) });
        }
      }),
    (err) => !stopped() && on({ id: 1, kind: "error", message: String(err) }),
  );
}

/** Reads `q` (without its id) in a worker; `on` gets every answer. Returns a
 *  function that ends the read. When the worker cannot start or stops before
 *  it is done, the document is read on the page instead (readHere). */
export function readInWorker(q: Omit<ReadRequest, "id">, on: (a: ReadAnswer) => void): () => void {
  let worker: Worker | null = null;
  let stopped = false;
  let sections = -1;
  let arrived = 0;
  const stop = (): void => {
    stopped = true;
    worker?.terminate();
    worker = null;
  };
  const instead = (): void => {
    worker?.terminate();
    worker = null;
    // From the start again (a new plan), also when it stopped half-way.
    sections = -1;
    arrived = 0;
    if (!stopped) readHere(q, on, () => stopped);
  };
  ready().then(
    (w) => {
      if (stopped) return w.terminate();
      worker = w;
      w.onmessage = (e: MessageEvent<ReadAnswer>) => {
        if (stopped) return;
        const a = e.data;
        if (a.kind === "plan") sections = a.sections.length;
        if (a.kind === "section") arrived++;
        on(a);
        if (a.kind === "error" || arrived === sections) stop();
      };
      w.onerror = () => !stopped && instead();
      w.postMessage({ ...q, id: 1 } satisfies ReadRequest);
    },
    () => !stopped && instead(),
  );
  return stop;
}

/** From this many characters a text's tasks are found in a worker: below it
 *  extractTasks takes a few milliseconds and a worker would only add its
 *  start-up. The same limit as SECTIONS_FROM_CHARS (see BIG_FILES.md). */
export const TASKS_OFF_PAGE_FROM_CHARS = 500_000;

/**
 * The tasks of `text` (extractTasks with `file`), found in a worker for a
 * long text so the page does not stop for them, and at once for a short one.
 * The worker ends when it has answered. When no worker can start (or it
 * fails), they are found on the page after all: slower, never missing.
 */
export function readTasksOffPage(text: string, file: string): Promise<Task[]> {
  const here = (): Task[] => extractTasks(text, { file });
  if (text.length < TASKS_OFF_PAGE_FROM_CHARS) return Promise.resolve(here());
  // The viewer and the host's task list both ask for the same file as it
  // opens: one worker answers both (BIG_FILES.md, Findings). Kept only while
  // it runs, so no old file's tasks stay in memory.
  if (asking && asking.text === text && asking.file === file) return asking.tasks.then((t) => t.slice());
  const tasks = ready()
    .then(
      (w) =>
        new Promise<Task[]>((resolve, reject) => {
          const got: Task[] = [];
          w.onmessage = (e: MessageEvent<TasksAnswer>) => {
            const a = e.data;
            if (a.kind !== "tasks") {
              w.terminate();
              return reject(new Error(a.message));
            }
            for (const t of a.tasks) got.push(t);
            if (a.more) return;
            w.terminate();
            resolve(got);
          };
          w.onerror = (e) => {
            w.terminate();
            reject(new Error(e.message || "the reading worker stopped"));
          };
          w.postMessage({ id: 1, kind: "tasks", text, file } satisfies TasksRequest);
        }),
    )
    .catch(here);
  const mine = { text, file, tasks };
  asking = mine;
  const done = (): void => {
    if (asking === mine) asking = null;
  };
  void tasks.then(done, done);
  return tasks;
}

/** The tasks being found right now (readTasksOffPage). */
let asking: { text: string; file: string; tasks: Promise<Task[]> } | null = null;

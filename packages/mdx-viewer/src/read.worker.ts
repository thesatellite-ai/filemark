/**
 * The reading worker: reads a long Markdown document off the page's thread
 * (readSections) and sends it back in sections. Built as one self-contained
 * script (tsup), started like shiki.worker.
 */
import { findText, readSections } from "./readSections";
import { extractTasks } from "@filemark/tasks/pure";
import { TASKS_PER_MESSAGE, WORKER_READY, type ReadAnswer, type ReadRequest, type TasksAnswer, type TasksRequest } from "./readProtocol";

const post = (a: ReadAnswer | TasksAnswer | typeof WORKER_READY): void => (self as unknown as Worker).postMessage(a);
post(WORKER_READY);

self.onmessage = (e: MessageEvent<ReadRequest | TasksRequest>) => {
  const q = e.data;
  try {
    if ("kind" in q) {
      const tasks = extractTasks(q.text, { file: q.file });
      let at = 0;
      do {
        const part = tasks.slice(at, at + TASKS_PER_MESSAGE);
        at += TASKS_PER_MESSAGE;
        post({ id: q.id, kind: "tasks", tasks: part, more: at < tasks.length });
      } while (at < tasks.length);
      return;
    }
    const at = performance.now();
    const { sections, headings, groups } = readSections(q);
    post({ id: q.id, kind: "plan", sections, headings, ms: performance.now() - at });
    groups.forEach((nodes, index) => post({ id: q.id, kind: "section", index, nodes, text: findText(nodes) }));
  } catch (err) {
    post({ id: q.id, kind: "error", message: String(err) });
  }
};

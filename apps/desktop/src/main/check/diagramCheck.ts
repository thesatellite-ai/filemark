// Reads mermaid diagrams away from the main process: loading mermaid takes
// half a second, and a diagram must never be able to hold the app up.
import { parentPort, workerData } from "node:worker_threads";
import { parseDiagram } from "../../../../../packages/mdx-viewer/src/mermaidParse";

export type DiagramMessage = { type: "start"; index: number } | { type: "fault"; index: number; message: string } | { type: "done" };

const send = (m: DiagramMessage): void => parentPort!.postMessage(m);

async function run(sources: readonly string[]): Promise<void> {
  for (const [index, source] of sources.entries()) {
    send({ type: "start", index });
    try {
      await parseDiagram(source);
    } catch (err) {
      send({ type: "fault", index, message: err instanceof Error ? err.message : String(err) });
    }
  }
  send({ type: "done" });
}

if (parentPort) void run((workerData as { sources: string[] }).sources);

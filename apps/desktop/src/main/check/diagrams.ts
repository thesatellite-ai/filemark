import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { log } from "../log";
import type { DiagramMessage } from "./diagramCheck";
import { faultOf, type FaultText } from "./diagramFault";

/** One diagram that takes longer is left out, and said so. */
const STUCK_MS = 15_000;

export interface DiagramFault extends FaultText {
  index: number;
}

export async function diagramFaults(sources: readonly string[]): Promise<DiagramFault[]> {
  const out: DiagramFault[] = [];
  // A stuck diagram ends its worker; the ones after it get a new one.
  for (let from = 0; from < sources.length; ) {
    const stuck = await runWorker(sources.slice(from), from, out);
    if (stuck === null) break;
    out.push({ index: stuck, line: null, message: "This diagram takes too long to read." });
    from = stuck + 1;
  }
  return out;
}

function runWorker(sources: readonly string[], offset: number, out: DiagramFault[]): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, "diagramCheck.cjs"), { workerData: { sources }, stdout: true, stderr: true });
    let current = 0;
    let timer: NodeJS.Timeout | undefined;
    const end = (then: () => void): void => {
      clearTimeout(timer);
      worker.removeAllListeners();
      void worker.terminate();
      then();
    };
    const watch = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => end(() => resolve(offset + current)), STUCK_MS);
    };
    watch();
    worker.on("message", (m: DiagramMessage) => {
      watch();
      if (m.type === "start") current = m.index;
      else if (m.type === "fault") out.push({ index: offset + m.index, ...faultOf(sources[m.index]!, m.message) });
      else end(() => resolve(null));
    });
    worker.on("error", (err) => {
      log("error", "Reading diagrams failed", err);
      end(() => reject(err));
    });
    worker.on("exit", () => end(() => reject(new Error("Reading the diagrams stopped."))));
  });
}

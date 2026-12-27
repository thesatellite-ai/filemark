import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultDeadlineMs, HighlightPool, type WorkerLike } from "./shikiPool";
import type { ToWorker } from "./shikiProtocol";

/** A worker that says it started and then never answers. */
function stuckWorker(firstUseMs?: number): WorkerLike {
  const worker: WorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage: (m: ToWorker) => {
      if (m.type === "highlight") worker.onmessage?.({ data: { type: "start", id: m.id, firstUseMs } });
    },
    terminate: vi.fn(),
  };
  return worker;
}

/** After how long the pool gives up on a one-line block. */
async function givesUpAfter(firstUseMs?: number): Promise<number> {
  const pool = new HighlightPool(() => stuckWorker(firstUseMs), { size: 1, deadlineMs: defaultDeadlineMs, startTimeoutMs: 20_000 });
  let done = false;
  void pool.highlight("x", "go", "github-dark").then(() => (done = true));
  await vi.advanceTimersByTimeAsync(0);
  let waited = 0;
  while (!done) {
    await vi.advanceTimersByTimeAsync(1);
    waited++;
  }
  return waited;
}

describe("the time limit of a block", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("is short for a grammar that was used before", async () => {
    expect(await givesUpAfter()).toBe(751);
  });

  it("is longer for a grammar's first block, by how slow the machine is now", async () => {
    expect(await givesUpAfter(40)).toBe(951);
    // One core shared by seven: the rest of the compiling took up to 1.3 s there.
    expect(await givesUpAfter(280)).toBe(2151);
  });

  it("always ends", async () => {
    expect(await givesUpAfter(60_000)).toBe(5751);
  });
});

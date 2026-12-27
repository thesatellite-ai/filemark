import type { CliErrorCode, CliResponse, WindowEvent, WindowRequest } from "../shared/contract";

/** Long enough for a window that is still loading a large project or
 *  drawing a very large file: a healthy window answers well within it. */
const ANSWER_TIMEOUT_MS = 60_000;
/** The window still has the request and may do it later, so say that rather
 *  than that it failed. */
const busy = (ms: number): string => `The window is busy and did not answer within ${ms / 1000} seconds. It may still do it; check with: filemark status`;

interface Waiting {
  done(response: CliResponse): void;
  timer: NodeJS.Timeout;
  /** The page has it. A page that loads again won't answer it any more. */
  delivered: boolean;
}

const failed = (message: string, code: CliErrorCode = "internal"): CliResponse => ({ ok: false, error: { code, message } });

/** Questions from the main process to one window, and their answers. */
export class WindowRequests {
  private next = 1;
  private readonly waiting = new Map<number, Waiting>();

  constructor(private readonly send: (event: WindowEvent) => void) {}

  /** Always settles: with the window's answer, or an error when it closes,
   *  loads again or takes too long. */
  ask(request: WindowRequest, timeoutMs = ANSWER_TIMEOUT_MS): Promise<CliResponse> {
    const id = this.next++;
    return new Promise((done) => {
      const timer = setTimeout(() => this.settle(id, failed(busy(timeoutMs))), timeoutMs);
      this.waiting.set(id, { done, timer, delivered: false });
      this.send({ type: "request", id, request });
    });
  }

  /** The event reached the page. */
  delivered(id: number): void {
    const waiting = this.waiting.get(id);
    if (waiting) waiting.delivered = true;
  }

  /** From the page. An id that is no longer waited for is ignored. */
  answer(id: unknown, response: CliResponse): void {
    if (typeof id === "number") this.settle(id, response);
  }

  /** The page loads again: what it was asked is lost; what still waits in the
   *  queue goes to the new page. */
  pageGone(): void {
    for (const [id, w] of this.waiting) if (w.delivered) this.settle(id, failed("The window loaded again before it answered."));
  }

  closed(): void {
    for (const id of [...this.waiting.keys()]) this.settle(id, failed("The window closed before it answered.", "window_closed"));
  }

  private settle(id: number, response: CliResponse): void {
    const waiting = this.waiting.get(id);
    if (!waiting) return;
    this.waiting.delete(id);
    clearTimeout(waiting.timer);
    waiting.done(response);
  }
}

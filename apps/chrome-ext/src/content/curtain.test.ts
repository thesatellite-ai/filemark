// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import code from "../../public/curtain.js?raw";
import worker from "../background/service-worker.ts?raw";

// Right after Chrome started or Filemark was installed, a file could load
// before the worker listened for loaded tabs: it stayed plain text until a
// reload. Now the page itself asks, until the worker answers.

const TAKEN = "data-filemark-injected";

function run(sendMessage: (msg: { type: string }) => Promise<unknown>, pathname = "/tmp/a.md"): void {
  const chrome = { runtime: { sendMessage, onMessage: { addListener() {} } } };
  new Function("chrome", "location", code)(chrome, { pathname });
}

beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.removeAttribute(TAKEN);
  document.getElementById("fv-curtain-style")?.remove();
  document.getElementById("fv-curtain-overlay")?.remove();
});
afterEach(() => void vi.useRealTimers());

it("asks again until the worker is there, then stops", async () => {
  const send = vi.fn().mockRejectedValueOnce(new Error("Receiving end does not exist.")).mockResolvedValueOnce(undefined).mockResolvedValue(true);
  run(send);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).toHaveBeenCalledTimes(3);
  expect(send).toHaveBeenCalledWith({ type: "fv:take-over" });
  expect(worker).toContain('msg?.type === "fv:take-over"');
});

it("does not ask for a page that was taken, or a file that is not ours", async () => {
  const send = vi.fn().mockResolvedValue(true);
  run(send, "/tmp/a.txt");
  run(send);
  document.documentElement.setAttribute(TAKEN, "file:///tmp/a.md");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(send).not.toHaveBeenCalled();
});

it("gives up in the end when nothing answers", async () => {
  const send = vi.fn().mockRejectedValue(new Error("no"));
  run(send);
  await vi.advanceTimersByTimeAsync(600_000);
  expect(send).toHaveBeenCalledTimes(7);
});

import type { DesktopBridge } from "../../shared/contract";
import { useWindow } from "./windowState";

declare global {
  interface Window {
    filemarkDesktop: DesktopBridge;
  }
}

export const bridge = window.filemarkDesktop;

/** What `attempt` started and which errors it showed while the command line
 *  runs a palette entry, so it can wait for the work and report how it went. */
export interface AttemptWatch {
  pending: Set<Promise<unknown>>;
  errors: string[];
}

let watch: AttemptWatch | null = null;

export function watchAttempts(next: AttemptWatch | null): void {
  watch = next;
}

/** Runs a bridge call and shows its error to the user. */
export function attempt<T>(work: Promise<T>): Promise<T | undefined> {
  const seen = watch;
  const done = work.catch((err: unknown) => {
    const text = err instanceof Error ? err.message : String(err);
    seen?.errors.push(text);
    useWindow.getState().notify(text);
    return undefined;
  });
  seen?.pending.add(done);
  return done;
}

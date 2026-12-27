import type { Monaco } from "./setup";

let loading: Promise<Monaco> | null = null;
let loaded: Monaco | null = null;

/** Monaco, loaded the first time anyone edits. */
export function loadMonaco(): Promise<Monaco> {
  loading ??= import("./setup").then((m) => (loaded = m.monaco));
  return loading;
}

/** Monaco when it is loaded already, else null. */
export const monacoNow = (): Monaco | null => loaded;

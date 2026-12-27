import { useSyncExternalStore } from "react";

/** While images are being saved, parts of a document that are not in the page
 *  (tabs that are not shown) are drawn too, out of sight. */
let running = 0;
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** True while an export needs every part of the document in the page. */
export const useDrawAll = (): boolean => useSyncExternalStore(subscribe, () => running > 0, () => false);

/** Returns a function that ends it. */
export function drawAllParts(): () => void {
  running++;
  for (const listener of listeners) listener();
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    running--;
    for (const listener of listeners) listener();
  };
}

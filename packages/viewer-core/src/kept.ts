import { useMemo } from "react";

/**
 * Values that are slow to make (a parsed document), kept across mounts so a
 * tab that comes back shows at once. A value is reused only while every input
 * is the very same object or string. The oldest goes first once there are too
 * many or they are too big together, so memory stays flat however many tabs,
 * or how large the files, are opened and closed.
 */
const KEEP = 64; // about 15 documents of 4 values each
/** In characters of the text the values were made from: a few large files,
 *  or many normal ones, never fifteen of 1 MB. */
const KEEP_SIZE = 2_000_000;

interface Kept {
  inputs: readonly unknown[];
  value: unknown;
  size: number;
}

const kept = new Map<string, Kept>();
let keptSize = 0;

/** The value for `slot`, made again only when an input changed. `size` is
 *  about how much it holds, as the length of the text it was made from. */
export function keep<T>(slot: string, inputs: readonly unknown[], make: () => T, size = 0): T {
  const hit = kept.get(slot);
  if (hit) {
    kept.delete(slot);
    keptSize -= hit.size;
  }
  const value = hit && hit.inputs.length === inputs.length && hit.inputs.every((v, i) => Object.is(v, inputs[i])) ? (hit.value as T) : make();
  kept.set(slot, { inputs, value, size });
  keptSize += size;
  // The value just asked for stays, even when it alone is over the limit.
  for (const [oldest, entry] of kept) {
    if (oldest === slot || (kept.size <= KEEP && keptSize <= KEEP_SIZE)) break;
    kept.delete(oldest);
    keptSize -= entry.size;
  }
  return value;
}

/** Like useMemo, but a later mount with the same inputs gets the same value. */
export function useKept<T>(slot: string, inputs: readonly unknown[], make: () => T, size = 0): T {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => keep(slot, inputs, make, size), inputs);
}

import { FEATURES, type Feature } from "../../shared/features";
import { attempt, bridge } from "./bridge";
import { commandById } from "./commands";
import { keysOf } from "./keys";
import { useWindow } from "./windowState";

/** The last version this Mac has run, in the shared storage. */
const SEEN_KEY = "seenVersion";

const newer = (a: string, b: string): boolean => a.localeCompare(b, undefined, { numeric: true }) > 0;

/** Features that came after `seen`, up to the version that runs now. */
export function featuresSince(seen: string, now: string): Feature[] {
  return FEATURES.filter((f) => f.since !== undefined && newer(f.since, seen) && !newer(f.since, now));
}

/** After an update, one quiet line says there is something new. A first start
 *  says nothing: everything is new then. */
export async function tellWhatIsNew(version: string): Promise<void> {
  const seen = await attempt(bridge.storageGet("global", SEEN_KEY));
  if (seen === version) return;
  await attempt(bridge.storageSet("global", SEEN_KEY, version));
  if (typeof seen !== "string") return;
  const fresh = featuresSince(seen, version);
  if (fresh.length === 0) return;
  const key = keysOf(commandById("help")!)[0];
  useWindow.getState().notify(`Filemark ${version} has ${fresh.length} new feature${fresh.length === 1 ? "" : "s"}. See What is new in Help${key ? ` (${key})` : ""}.`);
}

// Composition root for revision mode: bind the portable revision store to this
// host's persistence (see host/). Created once at module load — a
// stable singleton passed to <RevisionProvider store={…}>. A different host
// (web app, VS Code webview) swaps only its host; the rest of the
// revision feature is unchanged.
import { createRevisionStore } from "./revision";
import { getHost } from "./host";

export const revisionStore = createRevisionStore({
  get: (key) => getHost().revisions.get(key),
  set: (key, value) => getHost().revisions.set(key, value),
  remove: (key) => getHost().revisions.remove(key),
});

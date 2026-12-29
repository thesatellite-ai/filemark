import { activeView, useLibrary } from "@/app/store";
import { fileId } from "../../../shared/contract";
import type { FindWindowRequest } from "../../../shared/requests/find";
import { findOnPage, viewerRoot } from "../find/findInPage";
import { markHit, openPanel, start, useSearchPanel } from "../find/panel";
import { RequestError, type Handlers } from "./handlers";

/** How long a file may take to show before the window answers anyway. */
const SHOW_WAIT_MS = 4000;
/** The page counts as drawn once it has not changed for this long. */
const QUIET_MS = 250;

/** Waits until the file is shown and its page has stopped changing (code
 *  coloring, diagrams and tables are drawn after the text). */
async function shown(id: string): Promise<void> {
  const deadline = Date.now() + SHOW_WAIT_MS;
  while (useLibrary.getState().activeFileId !== id || !viewerRoot()?.textContent) {
    if (Date.now() > deadline) throw new RequestError("internal", "The window did not show the file in time.");
    await new Promise((r) => setTimeout(r, 25));
  }
  const root = viewerRoot()!;
  await new Promise<void>((resolve) => {
    let timer = window.setTimeout(done, QUIET_MS);
    const observer = new MutationObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(done, QUIET_MS);
    });
    const stop = window.setTimeout(done, Math.max(0, deadline - Date.now()));
    function done(): void {
      observer.disconnect();
      window.clearTimeout(timer);
      window.clearTimeout(stop);
      resolve();
    }
    observer.observe(root, { childList: true, subtree: true, characterData: true });
  });
}

export const findRequests: Handlers<FindWindowRequest> = {
  async "find.show"({ file, query, options }) {
    await shown(fileId(file));
    const found = await findOnPage(query, options);
    return { ...found, view: activeView(useLibrary.getState()) };
  },
  async "search.mark"({ file, query, options, at }) {
    const id = fileId(file);
    await shown(id);
    // Stops when you open another file before the match is marked.
    await markHit(id, query, options, at, () => useLibrary.getState().activeFileId === id);
    return null;
  },
  async "search.show"({ search }) {
    openPanel();
    await start(search);
    useSearchPanel.setState({ filters: Boolean(search.include || search.exclude) });
    return null;
  },
};

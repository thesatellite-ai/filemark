import { isGithubLink, isLinkText, readGithubLink } from "../../../shared/githubLink";
import { addLinkToDraft } from "../projectDraft";
import { useWindow } from "../windowState";
import { githubHosts } from "./state";

/** Opens the box for a link that was pasted or dropped on the window, ready
 *  for Enter. Nothing is fetched before that. */
export function takeLink(text: string, dropped = false): boolean {
  const link = text.trim();
  const { project, overlay, show, notify } = useWindow.getState();
  if (!isGithubLink(link, githubHosts())) {
    // Pasted text can be anything. A dropped link was meant for this window.
    const read = readGithubLink(link, githubHosts());
    if (dropped) notify(isLinkText(link) && !read.ok ? read.problem : "Only links to GitHub can be added.");
    return false;
  }
  if (overlay?.kind === "new-project") addLinkToDraft(link);
  else show(project ? { kind: "github", link } : { kind: "new-project", link });
  return true;
}

/** Text typed or pasted here is meant for the field itself. */
const TAKES_TEXT = "input, textarea, [contenteditable], .monaco-editor, [role=dialog]";

/** ⌘V anywhere in the window, when what was copied is a link to GitHub. */
export function listenForPastedLinks(): void {
  window.addEventListener("paste", (e) => {
    if (e.defaultPrevented || (e.target instanceof Element && e.target.closest(TAKES_TEXT))) return;
    if (takeLink(e.clipboardData?.getData("text/plain") ?? "")) e.preventDefault();
  });
}

import type { Command } from "../commands";
import { useWindow } from "../windowState";
import { checkDocuments } from "./CheckPage";
import { decide, finishReview, openChanges, reviewedFile, undoDecision, useReview } from "./state";

const file = (): string | null => reviewedFile();
const review = () => {
  const id = file();
  return id === null ? undefined : useReview.getState().files[id];
};
const changed = (): boolean => (review()?.changes ?? null) !== null;

/** In a project window: reviews, changes made outside Filemark, and the document check. */
export const REVIEW_COMMANDS: Command[] = [
  {
    id: "finish-review",
    title: "Finish the review of this file",
    group: "Notes and revisions",
    keywords: ["done", "agent", "answer", "request"],
    when: () => (review()?.requests.length ?? 0) > 0,
    run: () => finishReview(review()!.requests[0]!.id, ""),
  },
  {
    id: "show-changes",
    title: "Show changes made outside Filemark",
    group: "Notes and revisions",
    keywords: ["diff", "agent", "edits", "review", "what changed"],
    when: () => file() !== null,
    run: () => openChanges(file()!),
  },
  { id: "accept-changes", title: "Accept all changes in this file", group: "Notes and revisions", keywords: ["agent", "seen", "keep"], when: changed, run: () => decide(file()!, "accept") },
  { id: "reject-changes", title: "Reject all changes in this file", group: "Notes and revisions", keywords: ["agent", "put back", "revert"], when: changed, run: () => decide(file()!, "reject") },
  { id: "undo-change-decision", title: "Undo the last accept or reject", group: "Notes and revisions", keywords: ["changes", "agent"], run: () => undoDecision(null) },
  { id: "check-documents", title: "Check all documents", group: "Project", keywords: ["broken links", "problems", "lint", "diagrams", "pictures", "validate"], run: () => checkDocuments(null) },
  { id: "check-document", title: "Check this document", group: "File", keywords: ["broken links", "problems", "lint", "validate"], when: () => file() !== null, run: () => checkDocuments(file()) },
];

/** Also in the window without a project: it is about all of them. */
export const NEEDS_COMMANDS: Command[] = [
  { id: "needs-you", title: "Needs you", group: "App", keywords: ["review", "inbox", "agent", "changed", "waiting", "unread"], run: () => useWindow.getState().show({ kind: "needs" }) },
];

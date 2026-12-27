import { FileDiff, MessageSquareText } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { FileReview, ReviewInfo } from "../../../shared/requests/review";
import { decide, finishReview, openChanges, plural, useFileReview } from "./state";

const ROW = "flex h-8 items-center gap-2 border-b px-3 text-[12px]";
const SMALL = "h-6 px-2 text-xs";

export function changesText({ kind, count }: NonNullable<FileReview["changes"]>): string {
  if (kind === "removed") return "Deleted outside Filemark";
  if (kind === "added") return "New file, made outside Filemark";
  return count === null ? "Changed outside Filemark since you last accepted" : `${plural(count, "change")} made outside Filemark`;
}

/** Above the document: what an agent asks about this file, and what changed in it. */
export function ReviewBar({ fileId }: { fileId: string | null }) {
  const review = useFileReview(fileId);
  if (!fileId || !review || (!review.requests.length && !review.changes)) return null;
  return (
    <div className="@container bg-muted/40 shrink-0" data-review-bar>
      {review.requests.map((r) => (
        <Request key={r.id} request={r} notes={review.notes.length} />
      ))}
      {review.changes && (
        <div className={ROW} data-review-changes>
          <FileDiff className="text-muted-foreground size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">{changesText(review.changes)}</span>
          <Button variant="ghost" size="sm" className={SMALL} onClick={() => void openChanges(fileId)}>
            Show
          </Button>
          <Button variant="ghost" size="sm" className={SMALL} title="Marks them as seen; the file stays as it is" onClick={() => void decide(fileId, "accept")}>
            Accept all
          </Button>
        </div>
      )}
    </div>
  );
}

function Request({ request, notes }: { request: ReviewInfo; notes: number }) {
  const [answer, setAnswer] = useState("");
  const [sending, setSending] = useState(false);
  const done = (): void => {
    setSending(true);
    void finishReview(request.id, answer.trim()).finally(() => setSending(false));
  };
  const others = request.files.length - 1;
  return (
    <div className={ROW} data-review-request={request.id}>
      <MessageSquareText className="text-primary size-3.5 shrink-0" />
      <span className="min-w-0 flex-1 truncate" title={request.message || undefined}>
        <span className="font-medium">Review asked</span>
        {request.message && `: ${request.message}`}
        {others > 0 && <span className="text-muted-foreground"> (with {plural(others, "other file")})</span>}
      </span>
      <span className="text-muted-foreground shrink-0 hidden @2xl:inline">{notes ? plural(notes, "note") : "Select text to add a note"}</span>
      <input
        value={answer}
        onChange={(e) => setAnswer(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) done();
        }}
        placeholder="Answer (optional)"
        aria-label="Answer to the review, optional"
        className="border-input bg-background focus-visible:ring-ring/50 h-6 w-44 min-w-16 shrink rounded-md border px-2 text-[12px] outline-none focus-visible:ring-2"
      />
      <Button size="sm" className={SMALL} disabled={sending} title="Ends the review; the agent can read your notes" onClick={done}>
        Done
      </Button>
    </div>
  );
}

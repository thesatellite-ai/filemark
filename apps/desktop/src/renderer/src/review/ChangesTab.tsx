import { ArrowRight, Check, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { diffWordsWithSpace } from "diff";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { changesOfId, pathOfId } from "../../../shared/pages";
import type { ChangePiece, DecidedInfo, FileChanges } from "../../../shared/requests/review";
import { bridge } from "../bridge";
import { addressOfId } from "../library";
import { ago } from "./ago";
import { decide, plural, undoDecision, useReview } from "./state";

/** Longer pieces are shown without marking the words that differ. */
const WORDS_MAX_CHARS = 12_000;
/** Lines of one side drawn at first. */
const LINES = 60;

const SMALL = "h-6 gap-1 px-2 text-xs";

type Loaded = { waiting: FileChanges | null; decided: DecidedInfo[] } | { error: string } | null;

/** What was changed in a file outside Filemark, piece by piece. */
export function ChangesTab({ id }: { id: string }) {
  const file = changesOfId(id)!;
  const rev = useReview((s) => s.rev);
  const there = useLibrary((s) => s.files[file] !== undefined);
  const [loaded, setLoaded] = useState<Loaded>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    const address = addressOfId(file);
    if (!address) return setLoaded({ error: `${pathOfId(file)} is not in the project any more.` });
    bridge.review({ cmd: "changes", file: address }).then(
      (answer) => !gone && setLoaded(answer),
      (err: unknown) => !gone && setLoaded({ error: err instanceof Error ? err.message : String(err) }),
    );
    return () => {
      gone = true;
    };
  }, [file, rev, there]);

  const act = (work: Promise<void>): void => {
    setBusy(true);
    void work.finally(() => setBusy(false));
  };
  const go = (line: number): void => void useLibrary.getState().openLocation(file, { line });
  const answer = loaded && "waiting" in loaded ? loaded : null;
  const changes = answer?.waiting ?? null;
  const waits = changes !== null && (changes.pieces === null || changes.pieces.length > 0);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]" data-changes-view={file}>
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-[12px]">
        <span className="min-w-0 flex-1 truncate" title={pathOfId(file)}>
          <span className="font-medium">{pathOfId(file)}</span>
          {changes && waits && <span className="text-muted-foreground"> · {headText(changes)}</span>}
        </span>
        {waits && (
          <>
            <Button variant="ghost" size="sm" className={SMALL} disabled={busy} title="Marks them as seen; the file stays as it is" onClick={() => act(decide(file, "accept"))}>
              <Check className="size-3.5" />
              Accept all
            </Button>
            <Button variant="ghost" size="sm" className={SMALL} disabled={busy || changes.pieces === null} title="Puts the earlier text back; can be undone" onClick={() => act(decide(file, "reject"))}>
              <Undo2 className="size-3.5" />
              Reject all
            </Button>
          </>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {loaded && "error" in loaded && <p className="text-muted-foreground">{loaded.error}</p>}
        {answer && !waits && <p className="text-muted-foreground">No change waits in this file. Edits made outside Filemark show here, and the file is never held back for them.</p>}
        {waits && changes.pieces === null && <p className="text-muted-foreground">{changes.why} You can still accept the change.</p>}
        <ul className="flex flex-col gap-3">
          {changes?.pieces?.map((p) => (
            <Piece key={p.id} piece={p} deleted={changes.kind === "removed"} busy={busy} go={go} decide={(action) => act(decide(file, action, [p.id]))} />
          ))}
        </ul>
        {answer && answer.decided.length > 0 && <Decided list={answer.decided} busy={busy} undo={(d) => act(undoDecision(d))} />}
      </div>
    </div>
  );
}

function headText({ kind, pieces, at }: FileChanges): string {
  const what = kind === "removed" ? "deleted" : kind === "added" ? "new file" : pieces ? plural(pieces.length, "change") : "changed";
  return `${what}, ${ago(at)}`;
}

function Piece({ piece, deleted, busy, go, decide: choose }: { piece: ChangePiece; deleted: boolean; busy: boolean; go(line: number): void; decide(action: "accept" | "reject"): void }) {
  const [all, setAll] = useState(false);
  const { before, after } = piece;
  const [was, now] = useMemo(() => wordsOf(before.join("\n"), after.join("\n")), [before, after]);
  const longest = Math.max(before.length, after.length);
  return (
    <li className="bg-card overflow-hidden rounded-md border" data-change={piece.id}>
      <div className="bg-muted/40 flex h-7 items-center gap-1 border-b pl-2.5 pr-1 text-[12px]">
        <button type="button" disabled={deleted} onClick={() => go(piece.line)} title={deleted ? undefined : "Go to this place in the file"} className="group flex min-w-0 flex-1 items-center gap-1 text-left">
          <span className="text-muted-foreground shrink-0 tabular-nums">Line {piece.line}</span>
          {piece.heading && <span className="truncate">· {piece.heading}</span>}
          {!deleted && <ArrowRight className="text-muted-foreground size-3 shrink-0 opacity-0 group-hover:opacity-100" />}
        </button>
        <Button variant="ghost" size="sm" className="h-5 px-2 text-xs" disabled={busy} onClick={() => choose("accept")}>
          Accept
        </Button>
        <Button variant="ghost" size="sm" className="h-5 px-2 text-xs" disabled={busy} title="Puts the earlier text back; can be undone" onClick={() => choose("reject")}>
          Reject
        </Button>
      </div>
      <div className="font-mono text-[12px] leading-relaxed">
        {before.length > 0 && <Side parts={was} lines={before.length} cut={!all} sign="−" tone="border-rose-500 bg-rose-500/10" mark="bg-rose-500/25" label="Before" />}
        {after.length > 0 && <Side parts={now} lines={after.length} cut={!all} sign="+" tone="border-emerald-500 bg-emerald-500/10" mark="bg-emerald-500/25" label="Now" />}
      </div>
      {longest > LINES && (
        <button type="button" onClick={() => setAll(!all)} className="text-muted-foreground hover:text-foreground hover:bg-muted/50 h-6 w-full border-t text-[11px]">
          {all ? "Show less" : `Show all ${longest.toLocaleString()} lines`}
        </button>
      )}
    </li>
  );
}

interface Part {
  text: string;
  differs: boolean;
}

/** Both sides, with the words that differ marked when that says something. */
function wordsOf(before: string, after: string): [Part[], Part[]] {
  if (!before || !after || before.length + after.length > WORDS_MAX_CHARS) return [[{ text: before, differs: false }], [{ text: after, differs: false }]];
  const parts = diffWordsWithSpace(before, after);
  return [
    parts.filter((p) => !p.added).map((p) => ({ text: p.value, differs: p.removed })),
    parts.filter((p) => !p.removed).map((p) => ({ text: p.value, differs: p.added })),
  ];
}

function Side({ parts, lines, cut, sign, tone, mark, label }: { parts: Part[]; lines: number; cut: boolean; sign: string; tone: string; mark: string; label: string }) {
  return (
    <div className={cn("flex border-l-2", tone)}>
      <span aria-label={label} className="text-muted-foreground w-5 shrink-0 select-none py-1 text-center">
        {sign}
      </span>
      <div className={cn("min-w-0 flex-1 whitespace-pre-wrap py-1 pr-2 [overflow-wrap:anywhere]", cut && lines > LINES && "max-h-[74rem] overflow-hidden")}>
        {parts.map((p, i) => (p.differs ? <mark key={i} className={cn("text-foreground rounded-sm", mark)}>{p.text}</mark> : <span key={i}>{p.text}</span>))}
        {parts.every((p) => p.text === "") && <span className="text-muted-foreground italic">empty line</span>}
      </div>
    </div>
  );
}

function Decided({ list, busy, undo }: { list: DecidedInfo[]; busy: boolean; undo(id: string): void }) {
  return (
    <section className="mt-5" data-decided>
      <h2 className="text-muted-foreground mb-1 text-[11px] font-semibold uppercase tracking-wider">Decided</h2>
      <ul>
        {list.map((d) => (
          <li key={d.id} className="flex h-7 items-center gap-2 text-[12px]">
            <span className="min-w-0 flex-1 truncate">
              {d.action === "accepted" ? "Accepted" : "Rejected"} {plural(d.pieces.length, "change")}
              {d.pieces[0] && ` at line ${d.pieces[0].line}`}
              <span className="text-muted-foreground"> · {d.undone ? "undone" : ago(d.at)}</span>
            </span>
            {d.canUndo && !d.undone && (
              <Button variant="ghost" size="sm" className="h-5 px-2 text-xs" disabled={busy} onClick={() => undo(d.id)}>
                Undo
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

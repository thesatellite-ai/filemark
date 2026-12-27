import { RefreshCw } from "lucide-react";
import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import { fileId } from "../../../shared/contract";
import { pathOfId } from "../../../shared/pages";
import type { CheckAnswer, CheckProblem } from "../../../shared/requests/review";
import { bridge } from "../bridge";
import { addressOfId } from "../library";
import { useWindow } from "../windowState";
import { plural } from "./state";

/** Problems drawn at most; the command line lists them all. */
const DRAWN = 1000;

const WORDS: Record<CheckProblem["rule"], string> = {
  link: "Link",
  heading: "Heading",
  picture: "Picture",
  diagram: "Diagram",
  block: "Block",
  code: "Code block",
  table: "Table",
  frontmatter: "Frontmatter",
  task: "Task",
};

interface CheckState {
  /** One file's id, or null for the whole project. */
  scope: string | null;
  running: boolean;
  answer: CheckAnswer | null;
  error: string | null;
}

export const useCheck = create<CheckState>(() => ({ scope: null, running: false, answer: null, error: null }));
let turn = 0;

/** Checks the project, or one file, and keeps the result for the page. */
export async function runCheck(scope: string | null): Promise<void> {
  const mine = ++turn;
  const file = scope && addressOfId(scope);
  useCheck.setState({ scope: file ? scope : null, running: true, error: null, answer: null });
  try {
    const answer = await bridge.review({ cmd: "check", file: file || null });
    if (mine === turn) useCheck.setState({ running: false, answer });
  } catch (err) {
    if (mine === turn) useCheck.setState({ running: false, error: err instanceof Error ? err.message : String(err) });
  }
}

/** Opens the page and checks. */
export function checkDocuments(scope: string | null): Promise<void> {
  useWindow.getState().show({ kind: "check" });
  return runCheck(scope);
}

/** Broken links, pictures, diagrams and blocks, each a click from its line. */
export function CheckPage() {
  const { scope, running, answer, error } = useCheck();
  const drawn = answer?.problems.slice(0, DRAWN) ?? [];
  const byFile = grouped(drawn);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]" data-page="check">
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-[12px]">
        <span className="text-muted-foreground min-w-0 flex-1 truncate" role="status">
          {running ? "Checking…" : answer ? `${answer.problemCount ? plural(answer.problemCount, "problem") : "No problems"} in ${plural(answer.documents, "document")}` : ""}
          {scope && ` · ${pathOfId(scope)}`}
        </span>
        {scope && (
          <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" disabled={running} onClick={() => void runCheck(null)}>
            Check the whole project
          </Button>
        )}
        <Button variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" disabled={running} onClick={() => void runCheck(scope)}>
          <RefreshCw className="size-3" />
          {answer || running ? "Check again" : "Check the project"}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto py-1">
        {error && <p className="text-destructive px-3 py-2">{error}</p>}
        {!answer && !running && !error && <p className="text-muted-foreground px-4 py-8 text-center">Finds broken links, missing pictures, diagrams that can't be drawn and badly written blocks, tables and tasks. It only reads; your files stay as they are.</p>}
        {[...byFile].map(([id, problems]) => (
          <section key={id} className="mb-2" data-check-file={id}>
            <h2 className="truncate px-3 py-1 text-[12px] font-semibold" title={problems[0]!.path}>
              {pathOfId(id)} <span className="text-muted-foreground font-normal">{problems.length}</span>
            </h2>
            <ul>
              {problems.map((p, i) => (
                <li key={i}>
                  <button type="button" onClick={() => void useLibrary.getState().openLocation(id, { line: p.line })} className="hover:bg-accent/50 flex w-full items-baseline gap-2 px-3 py-0.5 text-left text-[12px]">
                    <span className="text-muted-foreground w-10 shrink-0 text-right tabular-nums">{p.line}</span>
                    <span className="text-muted-foreground w-20 shrink-0">{WORDS[p.rule]}</span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{shortened(p)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {answer && answer.problems.length > DRAWN && <p className="text-muted-foreground px-3 py-2 text-[12px]">{(answer.problems.length - DRAWN).toLocaleString()} more: see them all with filemark check.</p>}
      </div>
    </div>
  );
}

/** Paths as the sidebar has them: without the folder the file is in. */
const shortened = ({ message, path, file }: CheckProblem): string => (path.endsWith(`/${file.relPath}`) ? message.replaceAll(path.slice(0, -file.relPath.length), "") : message);

function grouped(problems: readonly CheckProblem[]): Map<string, CheckProblem[]> {
  const out = new Map<string, CheckProblem[]>();
  for (const p of problems) {
    const id = fileId(p.file);
    const list = out.get(id);
    if (list) list.push(p);
    else out.set(id, [p]);
  }
  return out;
}

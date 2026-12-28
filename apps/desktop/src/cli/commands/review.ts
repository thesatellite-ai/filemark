import { flag, option, toPath, toProject, UsageError, wholeNumber } from "../args";
import type { ChangedFile, ChangePiece, CheckAnswer, DecideAnswer, DecidedInfo, FileChanges, NeedRow, ReviewInfo, ReviewNote, ReviewStatus, UndoneDecision } from "../../shared/requests/review";
import { columns, plural, short } from "../render";
import type { ArgSpec, CommandSpec, OptionSpec } from "../spec";
import { FILE_ARG, NO_PROJECT, PROJECT_ARG, PROJECT_OPTION } from "./core";
import { MAX_READ_TEXT } from "../../shared/readLimit";

const NO_FILE = "The file is in no project, or is not there.";
const REVIEW_ARG: ArgSpec = { name: "REVIEW", summary: "Its id, as review request and review list print it." };
const NOTE_ID: ArgSpec = { name: "NOTE", summary: "Its id, as review status and review notes print it." };
const NO_REVIEW = "No review has that id.";
const NO_NOTE = "No note has that id.";
const FREE = "Nothing waits for this: a change made outside Filemark is on disk at once, and the program that made it goes on working.";
const REVIEW_FIELDS = "{id, project, state (open, done, canceled), message, answer, at, doneAt, cleared, files: [{path, file, there}]}";
const NOTE_FIELDS = "{id, path, heading, line, lineEnd, quote, text, resolved, replies: [{text, at}]}";
const PIECE_OPTION: OptionSpec = { value: "ID", summary: "Only this piece, by its id in changes show. Can be given more than once.", many: true };

function ago(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

function noteText(n: ReviewNote): string {
  const at = n.line === null ? "" : `:${n.line}${n.lineEnd !== null && n.lineEnd !== n.line ? `-${n.lineEnd}` : ""}`;
  return [
    `${n.id}  ${short(n.path)}${at}${n.heading ? `  ${n.heading}` : ""}${n.resolved ? "  (resolved)" : ""}`,
    `  > ${n.quote}`,
    ...n.text.split("\n").map((l) => `  ${l}`),
    ...n.replies.map((r) => `  Reply (${ago(r.at)}): ${r.text}`),
  ].join("\n");
}

const reviewLine = (r: ReviewInfo): string[] => [r.id, r.state, ago(r.at), r.project, `${short(r.files[0]?.path ?? "")}${r.files.length > 1 ? ` and ${r.files.length - 1} more` : ""}`, r.message.split("\n")[0]!];

function statusText(r: ReviewStatus): string {
  const head = r.state === "open" ? `Review ${r.id} is open: not answered yet${r.timedOut ? ", and the time is up" : ""}.` : r.state === "done" ? `Review ${r.id} is done.` : `Review ${r.id} was canceled.`;
  return [head, ...(r.answer ? [`Answer: ${r.answer}`] : []), ...r.files.map((f) => `  ${short(f.path)}${f.there ? "" : "  (not there any more)"}`), r.notes.length ? `${plural(r.notes.length, "note")}:` : "No notes.", ...r.notes.map(noteText)].join("\n");
}

const pieceText = (p: ChangePiece): string =>
  [`${p.id}  line ${p.line}${p.heading ? `  ${p.heading}` : ""}`, ...p.before.map((l) => `  - ${l}`), ...p.after.map((l) => `  + ${l}`)].join("\n");

const decidedText = (d: DecidedInfo): string =>
  [`${d.id}  ${d.action}${d.undone ? ", undone" : ""}  ${ago(d.at)}  ${short(d.path)}`, ...d.pieces.flatMap((p) => [`  line ${p.line}`, ...p.before.map((l) => `  - ${l}`), ...p.after.map((l) => `  + ${l}`)])].join("\n");

const KIND = { changed: "changed", added: "new", removed: "deleted" } as const;

type Decided = { project: string; files: DecideAnswer[]; failed: { path: string; why: string }[] };

const decideCommand = (action: "accept" | "reject"): CommandSpec => {
  const past = action === "accept" ? "Accepted" : "Rejected";
  return {
    name: `changes ${action}`,
    runs: "starts",
    summary: action === "accept" ? "Mark changes made outside Filemark as seen; the files stay as they are" : "Put back the text from before changes made outside Filemark",
    args: [{ ...FILE_ARG, optional: true }],
    options: {
      piece: PIECE_OPTION,
      all: { summary: "Every waiting change of the project, instead of one file." },
      project: { ...PROJECT_OPTION, summary: "With --all: the project. Default: the one of the current folder." },
    },
    details: [
      ...(action === "accept"
        ? [FREE, "Accepting writes nothing to your files. The text as it is now becomes the text that the next change is compared with."]
        : [
            "Works on the file as it is now: only the lines of the piece go back, anything written elsewhere since stays. When the piece is not there any more, nothing is written and the command says so.",
            "A new file goes to the Trash, a deleted one is made again. A file with unsaved text in a window is left alone.",
          ]),
      "Take it back with: changes undo.",
      "Exits with 1 when a file was left alone (listed under failed), 0 when every one was done.",
    ],
    output: `What was ${past.toLowerCase()} and what is left. --json: {project, files: [{path, action, done, missing, left, id}], failed: [{path, why}]}; id is for changes undo.`,
    errors: [NO_FILE, "The piece is not in the file any more: it changed again since.", ...(action === "reject" ? ["No earlier text is kept (a large or binary file).", "The window has unsaved text for the file."] : [])],
    examples: [`filemark changes ${action} docs/plan.md`, `filemark changes ${action} docs/plan.md --piece 3f9a01bc`, `filemark changes ${action} --all --project site --json`],
    request(typed) {
      const all = flag(typed, "all");
      const [file] = typed.args;
      const pieces = (typed.options.piece as string[] | undefined) ?? [];
      if (all === (file !== undefined)) throw new UsageError("Name one file, or give --all for the whole project.");
      if (all && pieces.length) throw new UsageError("--piece needs its file.");
      return { cmd: "changes.decide", action, project: toProject(option(typed, "project")), path: file === undefined ? null : toPath(file), pieces };
    },
    exitCode: (r: Decided) => (r.failed.length ? 1 : 0),
    render(r: Decided) {
      const rows = r.files.filter((f) => f.done).map((f) => `${past} ${plural(f.done, "piece")} in ${short(f.path)}${f.left ? `, ${f.left} left` : ""}${f.missing.length ? `; not there any more: ${f.missing.join(", ")}` : ""}${f.id ? `  (undo: ${f.id})` : ""}`);
      return [...rows, ...r.failed.map((f) => `Left alone ${short(f.path)}: ${f.why}`)].join("\n") || "No waiting changes.";
    },
  };
};

const UNDONE_FILE: Record<UndoneDecision["file"], string> = { unchanged: "The file did not change.", written: "The changed text is in the file again.", trashed: "The file is in the Trash again." };

export const reviewCommands: CommandSpec[] = [
  {
    name: "review request",
    runs: "starts",
    summary: "Ask the user to review files, and go on working",
    args: [{ name: "FILE", summary: "One or more files of one project.", many: true }],
    options: { message: { value: "TEXT", summary: "What to look at, shown above the document." } },
    details: [
      "Returns at once with an id. The files appear in Needs you with the message; no window comes forward. The user adds notes to the text and presses Done.",
      "Look at the answer any time with review status, or wait for it with review wait.",
    ],
    output: `The id and the files. --json: ${REVIEW_FIELDS}.`,
    errors: [NO_FILE, "The files are in different projects.", "Filemark can't show this kind of file."],
    examples: ['filemark review request docs/plan.md --message "Is the order right?"', "filemark review request docs/plan.md docs/risks.md --json"],
    request: (typed) => ({ cmd: "review.request", paths: typed.args.map(toPath), message: option(typed, "message") ?? "" }),
    render: (r: ReviewInfo) => `Asked for a review of ${plural(r.files.length, "file")}: ${r.id}\nLook at it with: filemark review status ${r.id}`,
  },
  {
    name: "review list",
    runs: "reads",
    summary: "List the reviews that were asked for",
    options: { project: { ...PROJECT_OPTION, summary: "Only this project. Default: every project." }, all: { summary: "Also the done and canceled ones." } },
    output: `Id, state, age, project, file and message, newest first. --json: [${REVIEW_FIELDS}].`,
    errors: [NO_PROJECT],
    examples: ["filemark review list", "filemark review list --all --project site --json"],
    request(typed) {
      const project = option(typed, "project");
      return { cmd: "review.list", project: project === undefined ? null : toProject(project), all: flag(typed, "all") };
    },
    render: (rows: ReviewInfo[]) => (rows.length ? columns(rows.map(reviewLine)) : "No reviews."),
  },
  {
    name: "review status",
    runs: "reads",
    summary: "Show a review: its state, the answer and every note on its files",
    args: [REVIEW_ARG],
    details: ["Works any time, also before Done and with Filemark closed."],
    output: `The state, then each note with file, line, heading and quoted text. --json: the review as in review request, and notes: [${NOTE_FIELDS}].`,
    errors: [NO_REVIEW],
    examples: ["filemark review status r-4c1f0a", "filemark review status r-4c1f0a --json"],
    request: (typed) => ({ cmd: "review.status", id: typed.args[0]! }),
    render: statusText,
  },
  {
    name: "review wait",
    runs: "reads",
    summary: "Wait until the user is done with a review, then print its notes",
    args: [REVIEW_ARG],
    options: { timeout: { value: "SECONDS", summary: "How long to wait at most. Default: 600. 0 only looks." } },
    details: ["Only this command waits, and only its caller. When the time is up it prints the notes so far and exits with 1; the review stays open.", "With Filemark closed nobody can answer, so it returns at once."],
    output: "As review status. --json: also timedOut.",
    errors: [NO_REVIEW],
    examples: ["filemark review wait r-4c1f0a --timeout 0", "filemark review wait r-4c1f0a --timeout 0 --json"],
    request: (typed) => ({ cmd: "review.wait", id: typed.args[0]!, timeoutMs: wholeNumber(option(typed, "timeout") ?? "600", "--timeout", 0) * 1000 }),
    exitCode: (r: ReviewStatus) => (r.timedOut ? 1 : 0),
    render: statusText,
  },
  {
    name: "review done",
    runs: "starts",
    summary: "Finish a review, as the Done button does",
    args: [REVIEW_ARG],
    options: { message: { value: "TEXT", summary: "An answer to the whole review." } },
    output: "As review status.",
    errors: [NO_REVIEW, "The review is done or canceled already."],
    examples: ["filemark review done r-4c1f0a", 'filemark review done r-4c1f0a --message "Good to go" --json'],
    request: (typed) => ({ cmd: "review.done", id: typed.args[0]!, answer: option(typed, "message") ?? "" }),
    render: statusText,
  },
  {
    name: "review cancel",
    runs: "starts",
    summary: "Take back a review that is not needed any more",
    args: [REVIEW_ARG],
    details: ["Notes already written stay on the files."],
    output: "As review status.",
    errors: [NO_REVIEW, "The review is done or canceled already."],
    examples: ["filemark review cancel r-4c1f0a", "filemark review cancel r-4c1f0a --json"],
    request: (typed) => ({ cmd: "review.cancel", id: typed.args[0]! }),
    render: statusText,
  },
  {
    name: "review notes",
    runs: "reads",
    summary: "List the notes on any file, open or not",
    args: [FILE_ARG],
    output: `Each note with its id, line, heading, quoted text and replies. --json: [${NOTE_FIELDS}].`,
    errors: [NO_FILE],
    examples: ["filemark review notes docs/plan.md", "filemark review notes docs/plan.md --json"],
    request: (typed) => ({ cmd: "review.notes", path: toPath(typed.args[0]!) }),
    render: (notes: ReviewNote[]) => notes.map(noteText).join("\n") || "No notes.",
  },
  {
    name: "review reply",
    runs: "starts",
    summary: "Answer a note; the user sees it under the note",
    args: [NOTE_ID, { name: "TEXT", summary: "The answer.", many: true }],
    options: { resolve: { summary: "Also mark the note as resolved." } },
    output: `The note. --json: ${NOTE_FIELDS}.`,
    errors: [NO_NOTE],
    examples: ['filemark review reply n-1a2b3c "Moved to the first step" --resolve', 'filemark review reply n-1a2b3c "Which owner do you mean?" --json'],
    request: (typed) => ({ cmd: "review.reply", note: typed.args[0]!, text: typed.args.slice(1).join(" "), resolve: flag(typed, "resolve") }),
    render: noteText,
  },
  {
    name: "review resolve",
    runs: "starts",
    summary: "Mark a note as resolved, or open it again",
    args: [NOTE_ID],
    options: { open: { summary: "Open it again instead." } },
    output: `The note. --json: ${NOTE_FIELDS}.`,
    errors: [NO_NOTE],
    examples: ["filemark review resolve n-1a2b3c", "filemark review resolve n-1a2b3c --open --json"],
    request: (typed) => ({ cmd: "review.resolve", note: typed.args[0]!, on: !flag(typed, "open") }),
    render: noteText,
  },
  {
    name: "changes list",
    runs: "reads",
    summary: "List files that other programs changed since the changes were last accepted",
    args: [PROJECT_ARG],
    options: { rejected: { summary: "What was rejected instead, with the text that was put back." } },
    details: [
      FREE,
      "Any edit outside Filemark counts; text saved in a Filemark window and files made or changed with filemark file commands do not, except while a review is open in the project (filemark review request): then an edit by filemark file write, new, copy or delete counts too, so it can be reviewed. Keeping track starts when a project is first opened, or first asked about here with Filemark running.",
      "More than 50 files at once, as after a git checkout, are one group.",
    ],
    output: "Kind, age and path, newest first. --json: {project, files: [{path, file, project, kind (changed, added, removed), at, together}]}. With --rejected: {project, rejected: [{id, action, path, at, undone, canUndo, pieces: [{line, before, after}]}]}.",
    errors: [NO_PROJECT],
    examples: ["filemark changes list", "filemark changes list site --rejected --json"],
    request: (typed) => ({ cmd: "changes.list", project: toProject(typed.args[0]), rejected: flag(typed, "rejected") }),
    render(r: { files: ChangedFile[] } | { rejected: DecidedInfo[] }) {
      if ("rejected" in r) return r.rejected.map(decidedText).join("\n") || "Nothing was rejected.";
      return r.files.length ? columns(r.files.map((f) => [KIND[f.kind], ago(f.at), short(f.path)])) : "No waiting changes.";
    },
  },
  {
    name: "changes show",
    runs: "reads",
    summary: "Show the waiting changes of a file, piece by piece, and what was decided before",
    args: [FILE_ARG],
    output: "Each piece with its id, line, heading, old (-) and new (+) lines. --json: {path, file, project, kind, at, together, pieces: [{id, heading, line, oldLine, before, after}] or null, why, decided: [{id, action, path, at, undone, canUndo, pieces}]}. pieces is null when no earlier text is kept; why says so.",
    details: ["Filemark keeps the earlier text of files up to 1 MB that are not binary. A change to a larger file is listed, but has no pieces and can't be rejected: accept marks it as seen. Working out the pieces of larger files would make every window wait."],
    errors: [NO_FILE],
    examples: ["filemark changes show docs/plan.md", "filemark changes show docs/plan.md --json"],
    request: (typed) => ({ cmd: "changes.show", path: toPath(typed.args[0]!) }),
    render(r: Omit<FileChanges, "kind"> & { kind: FileChanges["kind"] | null }) {
      const now = r.kind === null ? "No waiting changes." : r.pieces ? r.pieces.map(pieceText).join("\n") || `The file is ${KIND[r.kind]}.` : `The file is ${KIND[r.kind]}. ${r.why}`;
      return [now, ...(r.decided.length ? ["", "Decided before:", ...r.decided.map(decidedText)] : [])].join("\n");
    },
  },
  decideCommand("accept"),
  decideCommand("reject"),
  {
    name: "changes undo",
    runs: "starts",
    summary: "Take back an accept or a reject",
    args: [{ name: "ID", summary: "As changes accept, changes reject and changes show print it. Left out: the last one.", optional: true }],
    options: { project: PROJECT_OPTION },
    details: ["After a reject the changed text is written back, only where the lines around it are still the same."],
    output: "What was taken back and what happened to the file. --json: {project, path, action (accepted or rejected: what was taken back), id, pieces (how many), file (unchanged, written or trashed: what was done on disk), waiting (true: the change is in changes list again)}.",
    errors: [NO_PROJECT, "Nothing to undo.", "The file changed at the same place since; nothing is written."],
    examples: ["filemark changes undo", "filemark changes undo 5d20c7aa --project site --json"],
    request: (typed) => ({ cmd: "changes.undo", project: toProject(option(typed, "project")), id: typed.args[0] ?? null }),
    render: (r: UndoneDecision) => `Took back: ${r.action} ${r.pieces ? plural(r.pieces, "piece") : "the file"} in ${short(r.path)}. ${UNDONE_FILE[r.file]}${r.waiting ? " The change waits again." : ""}`,
  },
  {
    name: "check",
    runs: "reads",
    summary: "Find what a reader would see broken in documents: links, headings, pictures, diagrams and blocks",
    args: [{ name: "PATH", summary: "A file or a folder of a project. Left out: the whole project.", optional: true }],
    options: { project: PROJECT_OPTION },
    details: [
      "Finds: links and pictures that lead to nothing, headings that are not there, mermaid diagrams that can't be drawn, unknown components, tags that are not closed (also HTML's own, such as <details>, but not those HTML lets you leave open, such as <li>, <p> or <br>) or lack an empty line, tables that are not drawn, code blocks and front matter that never end, task ids used twice or missing, and task labels written a way Filemark does not read, such as due:2026-12-20 for ~2026-12-20, with the right way.",
      `Exits with 1 when it finds something or skips a document, 0 when all is well. A document over ${MAX_READ_TEXT} is not read: it is listed as skipped. Shows no window and works the same with Filemark closed. Web links are not tried.`,
      "Diagrams are read by mermaid without drawing them. A diagram that reads well but fails while it is laid out is not found.",
    ],
    output: "path:line, rule and reason; then the skipped documents and a count. --json: {project, documents, diagrams, problemCount, problems: [{path, file, line, rule (link, heading, picture, diagram, block, code, table, frontmatter, task), message}], skipped: [{path, reason}]}.",
    errors: [NO_FILE, NO_PROJECT, "The file is no markdown document."],
    examples: ["filemark check docs/plan.md", "filemark check docs --json", "filemark check --project site"],
    request(typed) {
      const [path] = typed.args;
      const project = option(typed, "project");
      return { cmd: "check.run", path: path === undefined ? null : toPath(path), project: path !== undefined && project === undefined ? null : toProject(project) };
    },
    exitCode: (r: CheckAnswer) => (r.problemCount || r.skipped.length ? 1 : 0),
    render(r: CheckAnswer) {
      const total = `${r.problemCount ? plural(r.problemCount, "problem") : "No problems"} in ${plural(r.documents, "document")} (${plural(r.diagrams, "diagram")} read).`;
      const skipped = r.skipped.map((s) => `Not checked: ${short(s.path)}, ${s.reason}.`);
      return [...(r.problems.length ? [columns(r.problems.map((p) => [`${short(p.path)}:${p.line}`, p.rule, p.message]))] : []), ...skipped, total].join("\n");
    },
  },
  {
    name: "needs list",
    runs: "reads",
    summary: "List what waits for the user in every project: reviews and files changed since they were last read",
    details: ["The same list as Needs you in the window."],
    output: "Id, age, project, file and reason, newest first. The id is a short one, for needs clear. --json: [{id, short, projectId, project, kind (review, changed, added, together), reason, at, review, files: [{path, file}], count}].",
    examples: ["filemark needs list", "filemark needs list --json"],
    request: () => ({ cmd: "needs.list" }),
    render: (rows: NeedRow[]) => (rows.length ? columns(rows.map((r) => [r.short, ago(r.at), r.project, `${short(r.files[0]?.path ?? "")}${r.count > 1 ? ` and ${r.count - 1} more` : ""}`, r.reason.split("\n")[0]!])) : "Nothing needs you."),
  },
  {
    name: "needs clear",
    runs: "starts",
    summary: "Take a line out of Needs you, or all of them",
    args: [{ name: "ITEM", summary: "Its id in needs list (id or short with --json), or the path of a file.", optional: true }],
    options: { all: { summary: "Everything." } },
    details: ["Only the list gets shorter: a review stays open and a change stays in changes list."],
    output: "How many lines. --json: {cleared}.",
    errors: ["Nothing in the list has that id or path."],
    examples: ["filemark needs clear r-4c1f0a", "filemark needs clear c-5d20c7aa", "filemark needs clear --all --json"],
    request(typed) {
      const [item] = typed.args;
      if (flag(typed, "all") === (item !== undefined)) throw new UsageError("Name one line, or give --all.");
      return { cmd: "needs.clear", row: item === undefined ? null : /^(r-|c-[0-9a-f]{8}$|changed:|added:|together:)/.test(item) ? item : toPath(item) };
    },
    render: (r: { cleared: number }) => `Cleared ${plural(r.cleared, "line")}.`,
  },
];

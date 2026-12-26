import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CaseSensitive, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Ellipsis, FileText, Folder, Folders, Regex, Square, WholeWord, X } from "lucide-react";
import { useLibrary } from "@/app/store";
import { cn } from "@/lib/utils";
import type { FileResult, LineResult, SearchScope } from "../../../shared/requests/find";
import type { MatchOptions } from "../../../shared/textMatch";
import { optionKey, optionOf, withKeys } from "./keyHints";
import { closePanel, collapseAll, edit, folderName, goTo, searchWholeProject, start, stop, toggleCollapsed, useSearchPanel } from "./panel";

const ROW_PX = 22;
/** Rows drawn above and below the visible ones. */
const OVERSCAN = 12;

type Row =
  | { kind: "project"; id: string; name: string; here: boolean; files: number; full: boolean }
  | { kind: "file"; id: string; result: FileResult; count: number }
  | { kind: "line"; id: string; index: number; hit: LineResult };

const SCOPES: { scope: SearchScope; label: string }[] = [
  { scope: "project", label: "This project" },
  { scope: "all", label: "All projects" },
];

/** The results grouped by project, in the order the projects first came. */
function byProject(results: Map<string, FileResult>): { id: string; name: string; here: boolean; files: [string, FileResult][] }[] {
  const groups = new Map<string, { id: string; name: string; here: boolean; files: [string, FileResult][] }>();
  for (const entry of results) {
    const p = entry[1].project ?? { id: "", name: "", here: true };
    const group = groups.get(p.id) ?? { ...p, files: [] };
    group.files.push(entry);
    groups.set(p.id, group);
  }
  return [...groups.values()];
}

function Toggle({ on, title, onClick, children }: { on: boolean; title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-sm transition-colors",
        on ? "bg-primary/15 text-primary ring-primary/40 ring-1" : "text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" title={title} aria-label={title} onClick={onClick} className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-6 shrink-0 items-center justify-center rounded-sm">
      {children}
    </button>
  );
}

const field = "bg-background h-7 w-full min-w-0 rounded-sm border px-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50";

/** A result line with its matches marked. */
function Marked({ hit }: { hit: LineResult }) {
  const parts: ReactNode[] = [];
  let at = 0;
  hit.spans.forEach(([s, e], i) => {
    if (s > at) parts.push(hit.text.slice(at, s));
    parts.push(
      <mark key={i} className="text-foreground rounded-[2px] px-0" style={{ background: "var(--fv-find-match)" }}>
        {hit.text.slice(s, e)}
      </mark>,
    );
    at = e;
  });
  parts.push(hit.text.slice(at));
  return <>{parts}</>;
}

const OPTION_NAMES: Record<keyof MatchOptions, string> = { matchCase: "match case", wholeWord: "whole word", regex: "regular expression" };

/** What to try when nothing was found: only the switches and filters that are on. */
function noResults(options: MatchOptions, filtered: boolean): string {
  const on = (Object.keys(OPTION_NAMES) as (keyof MatchOptions)[]).filter((o) => options[o]);
  const tries = ["Try fewer words"];
  if (on.length) {
    const names = on.map((o) => OPTION_NAMES[o]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0];
    tries.push(`turn off ${list} (${on.map(optionKey).join(", ")})`);
  }
  if (filtered) tries.push("empty the file fields");
  const last = tries.pop()!;
  return `No results. ${tries.length ? `${tries.join(", ")}, or ${last}` : last}.`;
}

function summary(lines: number, files: number, running: boolean, progress: { searched: number; total: number }, truncated: boolean, skipped: number, empty: string): string {
  if (running) return `Searching… ${progress.searched.toLocaleString()} of ${progress.total ? progress.total.toLocaleString() : "?"} files`;
  const found = lines ? `${lines.toLocaleString()} result${lines === 1 ? "" : "s"} in ${files.toLocaleString()} file${files === 1 ? "" : "s"}` : empty;
  const more = truncated ? ". There are more: narrow the search." : "";
  const left = skipped ? ` ${skipped} file${skipped === 1 ? " was" : "s were"} too large to search.` : "";
  return found + more + left;
}

/** The search panel, `⇧⌘F`: results grouped by file, each line with its number. */
export function SearchPanel() {
  const s = useSearchPanel();
  const chosen = s.scope === "folder" ? s.folder : null;
  // Gone from the project's folders now, or the last search found it gone on disk.
  const folderListed = useLibrary((l) => (chosen ? chosen.folderId in l.folders : true));
  // Named as the sidebar names it now (its name there can change); the saved name once it is gone.
  const liveName = useLibrary((l) => (chosen && l.folders[chosen.folderId] ? folderName(chosen.folderId, chosen.dir) : null));
  const inFolder = chosen && { ...chosen, name: liveName ?? chosen.name };
  const gone = inFolder !== null && (s.folderGone || !folderListed);
  const fieldLabel = s.scope === "all" ? "Search in all projects" : inFolder ? `Search in ${inFolder.name}` : "Search in all files";
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 600 });

  useEffect(() => {
    if (!s.open || !s.wantFocus) return;
    input.current?.focus();
    input.current?.select();
    useSearchPanel.setState({ wantFocus: false });
  }, [s.open, s.wantFocus]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const group of byProject(s.results)) {
      if (group.id) out.push({ kind: "project", id: group.id, name: group.name, here: group.here, files: group.files.length, full: s.full.has(group.id) });
      for (const [id, result] of group.files) {
        out.push({ kind: "file", id, result, count: result.lines.reduce((n, l) => n + l.count, 0) });
        if (!s.collapsed.has(id)) result.lines.forEach((hit, index) => out.push({ kind: "line", id, index, hit }));
      }
    }
    return out;
  }, [s.results, s.collapsed, s.full]);

  const lineCount = useMemo(() => {
    let n = 0;
    for (const r of s.results.values()) n += r.lines.length;
    return n;
  }, [s.results]);

  // The marked result stays in view when F4 moves to it.
  const selectedRow = s.selected ? rows.findIndex((r) => r.kind === "line" && r.id === s.selected!.file && r.index === s.selected!.line) : -1;
  useEffect(() => {
    const el = list.current;
    if (!el || selectedRow < 0) return;
    const top = selectedRow * ROW_PX;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_PX > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_PX - el.clientHeight;
  }, [selectedRow]);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setScroll({ top: el.scrollTop, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [s.open]);

  if (!s.open) return null;
  const first = Math.max(0, Math.floor(scroll.top / ROW_PX) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((scroll.top + scroll.height) / ROW_PX) + OVERSCAN);
  const toggle = (key: keyof MatchOptions) => edit({ options: { ...s.options, [key]: !s.options[key] } });

  const onListKey = (e: React.KeyboardEvent) => {
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
    e.preventDefault();
    const lines = rows.flatMap((r, i) => (r.kind === "line" ? [i] : []));
    if (!lines.length) return;
    const at = lines.indexOf(selectedRow);
    const next = e.key === "Enter" ? (at < 0 ? 0 : at) : e.key === "ArrowDown" ? Math.min(lines.length - 1, at + 1) : Math.max(0, at - 1);
    const row = rows[lines[next]!] as Extract<Row, { kind: "line" }>;
    if (e.key === "Enter") void goTo(row.id, row.index);
    else useSearchPanel.setState({ selected: { file: row.id, line: row.index } });
  };

  return (
    <aside
      aria-label="Search"
      className="bg-sidebar text-sidebar-foreground flex w-80 shrink-0 flex-col border-r"
      onKeyDown={(e) => {
        if (e.defaultPrevented) return;
        const option = optionOf(e);
        if (option) {
          e.preventDefault();
          toggle(option);
        } else if (e.key === "Escape") {
          // Esc leaves the panel open and gives the keys back to the page.
          e.preventDefault();
          (document.activeElement as HTMLElement | null)?.blur();
        }
      }}
    >
      <div className="flex h-8 shrink-0 items-center gap-1 px-3">
        <span className="text-muted-foreground flex-1 text-[11px] font-semibold uppercase tracking-wider">Search</span>
        {s.running && (
          <IconButton title="Stop searching" onClick={stop}>
            <Square className="size-3.5" />
          </IconButton>
        )}
        <IconButton title="Fold all files" onClick={() => collapseAll(true)}>
          <ChevronsDownUp className="size-3.5" />
        </IconButton>
        <IconButton title="Unfold all files" onClick={() => collapseAll(false)}>
          <ChevronsUpDown className="size-3.5" />
        </IconButton>
        <IconButton title="Close search (⇧⌘F)" onClick={closePanel}>
          <X className="size-3.5" />
        </IconButton>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 px-3 pb-2">
        <div className="flex items-center gap-1">
          <input
            ref={input}
            value={s.query}
            onChange={(e) => edit({ query: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void start();
              } else if (e.key === "ArrowDown" && rows.length) {
                e.preventDefault();
                list.current?.focus();
              }
            }}
            placeholder={fieldLabel}
            aria-label={fieldLabel}
            spellCheck={false}
            className={cn(field, s.error && "border-destructive")}
          />
          <Toggle on={s.options.matchCase} title={withKeys("Match case", optionKey("matchCase"))} onClick={() => toggle("matchCase")}>
            <CaseSensitive className="size-4" />
          </Toggle>
          <Toggle on={s.options.wholeWord} title={withKeys("Whole word", optionKey("wholeWord"))} onClick={() => toggle("wholeWord")}>
            <WholeWord className="size-4" />
          </Toggle>
          <Toggle on={s.options.regex} title={withKeys("Regular expression", optionKey("regex"))} onClick={() => toggle("regex")}>
            <Regex className="size-4" />
          </Toggle>
          <Toggle on={s.filters} title="Files to include and leave out" onClick={() => useSearchPanel.setState({ filters: !s.filters })}>
            <Ellipsis className="size-4" />
          </Toggle>
        </div>
        <div role="radiogroup" aria-label="Where to search" className="bg-muted/60 flex rounded-md p-0.5">
          {SCOPES.map(({ scope, label }) => (
            <button
              key={scope}
              type="button"
              role="radio"
              aria-checked={s.scope === scope}
              onClick={() => s.scope !== scope && edit({ scope })}
              className={cn(
                "h-5 flex-1 rounded-[5px] text-[11.5px] transition-colors",
                s.scope === scope ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {inFolder && (
          <div className="bg-muted/60 flex h-6 min-w-0 items-center gap-1.5 rounded-md pl-2 pr-0.5 text-[12px]" title={`Searching only in ${inFolder.name}, with the folders inside it. Files to include and leave out still apply.`}>
            <Folder className="text-muted-foreground size-3.5 shrink-0" />
            <span className="text-muted-foreground shrink-0">Folder:</span>
            <span className={cn("min-w-0 flex-1 truncate font-medium", gone ? "text-muted-foreground line-through" : "text-foreground")} data-search-folder>
              {inFolder.name}
            </span>
            <button
              type="button"
              onClick={searchWholeProject}
              title="Search the whole project"
              aria-label="Search the whole project"
              className="text-muted-foreground hover:bg-background hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded-sm"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}
        {(s.filters || s.include || s.exclude) && (
          <>
            <label className="text-muted-foreground text-[11px]">
              Files to include
              <input value={s.include} onChange={(e) => edit({ include: e.target.value })} placeholder="docs, *.md (commas between)" spellCheck={false} className={cn(field, "mt-0.5")} />
            </label>
            <label className="text-muted-foreground text-[11px]">
              Files to leave out
              <input value={s.exclude} onChange={(e) => edit({ exclude: e.target.value })} placeholder="archive, drafts" spellCheck={false} className={cn(field, "mt-0.5")} />
            </label>
          </>
        )}
        {gone && inFolder ? (
          <div className="text-[12px]" role="status">
            <p className="text-foreground">The folder {inFolder.name} is gone: it was removed from the project, or renamed or deleted on disk.</p>
            <button type="button" onClick={searchWholeProject} data-whole-project className="border-input bg-background hover:bg-accent hover:text-accent-foreground mt-1.5 h-6 rounded-md border px-2 text-[12px]">
              Search the whole project
            </button>
          </div>
        ) : s.error ? (
          <p className="text-destructive text-[12px]">{s.error}</p>
        ) : s.searched ? (
          <p className="text-muted-foreground text-[12px]" role="status">
            {summary(lineCount, s.results.size, s.running, s.progress, s.truncated, s.skipped, noResults(s.options, Boolean(s.include.trim() || s.exclude.trim())))}
          </p>
        ) : (
          <p className="text-muted-foreground text-[12px]">
            {s.scope === "all" ? "Type to find text in every file of every project, open or closed." : inFolder ? `Type to find text in every file of ${inFolder.name}.` : "Type to find text in every file of this project."}
          </p>
        )}
        {!s.running && s.missing.length > 0 && (
          <p className="text-muted-foreground text-[12px]" title={s.missing.map((m) => `${m.project}: ${m.path}`).join("\n")}>
            Not searched, {s.missing.length === 1 ? "a folder is" : `${s.missing.length} folders are`} missing: {s.missing.map((m) => `${m.project} (${m.path.split("/").pop()})`).join(", ")}.
          </p>
        )}
      </div>
      <div
        ref={list}
        tabIndex={0}
        role="tree"
        aria-label="Search results"
        onKeyDown={onListKey}
        onScroll={(e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}
        className="min-h-0 flex-1 overflow-y-auto outline-none"
      >
        <div style={{ height: rows.length * ROW_PX, position: "relative" }}>
          {rows.slice(first, last).map((row, i) => {
            const top = (first + i) * ROW_PX;
            if (row.kind === "project") {
              return (
                <div
                  key={`p:${row.id}`}
                  role="presentation"
                  title={`${row.name}${row.here ? " (this project)" : ""}${row.full ? ": more results than are shown. Narrow the search to see them." : ""}`}
                  style={{ top, height: ROW_PX }}
                  className="text-muted-foreground absolute inset-x-0 flex items-center gap-1.5 px-2 text-[12px]"
                >
                  <Folders className="size-3.5 shrink-0" />
                  <span className="text-foreground min-w-0 truncate font-semibold">{row.name}</span>
                  {row.here && <span className="shrink-0 text-[11px]">this project</span>}
                  <span className="flex-1" />
                  <span className="shrink-0 text-[11px] tabular-nums">
                    {row.files} file{row.files === 1 ? "" : "s"}
                    {row.full && ", more not shown"}
                  </span>
                </div>
              );
            }
            if (row.kind === "file") {
              const folded = s.collapsed.has(row.id);
              const name = row.result.path.split("/").pop()!;
              const dir = row.result.path.slice(0, -name.length - 1);
              return (
                <button
                  key={`f:${row.id}`}
                  type="button"
                  role="treeitem"
                  aria-expanded={!folded}
                  title={row.result.path}
                  onClick={() => toggleCollapsed(row.id)}
                  style={{ top, height: ROW_PX }}
                  className="hover:bg-accent/60 absolute inset-x-0 flex items-center gap-1 px-2 text-left text-[13px]"
                >
                  {folded ? <ChevronRight className="size-3.5 shrink-0" /> : <ChevronDown className="size-3.5 shrink-0" />}
                  <FileText className="text-muted-foreground size-3.5 shrink-0" />
                  <span className="truncate font-medium">{name}</span>
                  <span className="text-muted-foreground min-w-0 flex-1 truncate text-[11px]">{dir}</span>
                  <span className="bg-muted text-muted-foreground shrink-0 rounded-full px-1.5 text-[10px] tabular-nums">{row.count}</span>
                </button>
              );
            }
            const selected = s.selected?.file === row.id && s.selected.line === row.index;
            return (
              <button
                key={`l:${row.id}:${row.index}`}
                type="button"
                role="treeitem"
                aria-selected={selected}
                onClick={() => void goTo(row.id, row.index)}
                style={{ top, height: ROW_PX }}
                className={cn("absolute inset-x-0 flex items-center gap-2 pl-8 pr-2 text-left text-[12px]", selected ? "bg-accent text-accent-foreground" : "hover:bg-accent/60")}
              >
                <span className="text-muted-foreground w-9 shrink-0 text-right tabular-nums">{row.hit.line}</span>
                <span className="min-w-0 flex-1 truncate whitespace-pre font-mono text-[11.5px]">
                  <Marked hit={row.hit} />
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </aside>
  );
}

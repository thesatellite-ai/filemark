import { defaultFilter } from "cmdk";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Kbd } from "@/components/ui/kbd";
import { FileIcon } from "@/app/shell/fileIcons";
import { cn } from "@/lib/utils";
import { commandsPage } from "./commands";
import type { Choice, ListPage, Page, PromptPage } from "./palette";
import { useWindow } from "./windowState";
import { nfc } from "../../shared/sameText";

/** More rows than this don't help anyone, and typing one more letter does. */
const MAX_ROWS = 100;
/** Commands used lately win a close race. */
const EARLIER_BONUS = 0.05;
/** A match in the title counts for more than one in the other words. */
const OTHER_WORDS_WEIGHT = 0.6;

/** Runs commands and picks from lists, with the keyboard only. */
export function CommandPalette({ page }: { page?: Page }) {
  const [stack, setStack] = useState<Page[]>([page ?? commandsPage]);
  const close = useWindow((s) => s.closeOverlay);
  const top = stack.at(-1)!;
  const back = (): void => (stack.length > 1 ? setStack(stack.slice(0, -1)) : close());

  // The same key can bring up another list while this one is open.
  useEffect(() => setStack([page ?? commandsPage]), [page]);

  const pick = (choice: Choice): void => {
    choice.picked?.();
    if (choice.page) {
      setStack([...stack, choice.page()]);
      return;
    }
    close();
    // Once the palette is gone, so that what it does can take the focus.
    window.setTimeout(() => void choice.run?.(), 0);
  };

  return (
    <div
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        back();
      }}
    >
      {"prompt" in top ? (
        <Prompt key={stack.length} page={top} onBack={stack.length > 1 ? back : undefined} onDone={close} />
      ) : (
        <List key={stack.length} page={top} onBack={stack.length > 1 ? back : undefined} onPick={pick} />
      )}
    </div>
  );
}

function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label="Back"
      title="Back (Esc)"
      onClick={onBack}
      className="text-muted-foreground hover:bg-accent hover:text-foreground ml-1.5 flex size-6 shrink-0 items-center justify-center rounded-sm"
    >
      <ChevronLeft className="size-4" />
    </button>
  );
}

function List({ page, onBack, onPick }: { page: ListPage; onBack?: () => void; onPick: (choice: Choice) => void }) {
  const [choices, setChoices] = useState<Choice[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState("");
  const listRef = useRef<HTMLDivElement>(null);
  const projectsRev = useWindow((s) => s.projectsRev);
  const [note] = useState(() => page.note?.());
  // ">", "@" or ":120" may hand the typed text to another list.
  const routed = useMemo(() => page.route?.(query), [page, query]);
  const shown = routed?.page ?? page;
  const shownQuery = routed?.query ?? query;

  useEffect(() => {
    let stale = false;
    void Promise.resolve(shown.load()).then((loaded) => {
      if (stale) return;
      setChoices(loaded);
      setSelected((now) => (loaded.some((c) => c.id === now) ? now : ((loaded.find((c) => c.preselect) ?? loaded[0])?.id ?? "")));
    });
    return () => {
      stale = true;
    };
  }, [shown, projectsRev]);

  const rows = useMemo(() => rank(choices ?? [], shownQuery), [choices, shownQuery]);
  const typed = shownQuery.trim() !== "";
  const explain = rows.find((r) => r.id === selected)?.explain;
  // While typing, the best match is selected.
  useEffect(() => {
    if (typed) setSelected(rows[0]?.id ?? "");
  }, [rows, typed]);

  // Groups are only for browsing. While typing, the best match comes first.
  const groups = useMemo(() => {
    const out: { name: string; rows: Choice[] }[] = [];
    for (const row of rows) {
      const name = typed ? "" : (row.group ?? "");
      if (out.at(-1)?.name !== name) out.push({ name, rows: [] });
      out.at(-1)!.rows.push(row);
    }
    return out;
  }, [rows, typed]);

  return (
    <Command shouldFilter={false} loop value={selected} onValueChange={setSelected} className="[&_[data-slot=command-input-wrapper]]:h-10 [&_[data-slot=command-input-wrapper]]:flex-1 [&_[data-slot=command-input-wrapper]]:border-0">
      <div className="flex items-center border-b">
        {onBack && <BackButton onBack={onBack} />}
        <CommandInput
          autoFocus
          value={query}
          placeholder={page.placeholder}
          className="h-9 py-0 text-[13px]"
          onValueChange={(next) => {
            setQuery(next);
            listRef.current?.scrollTo({ top: 0 });
          }}
          onKeyDown={(e) => {
            if (e.key !== "Backspace" || query !== "" || !onBack) return;
            e.preventDefault();
            onBack();
          }}
        />
      </div>
      {note && !typed && <p className="text-muted-foreground border-b px-3 py-1.5 text-[11px]">{note}</p>}
      <CommandList ref={listRef} className="max-h-[min(60vh,420px)] scroll-py-7 p-1">
        {choices && rows.every((r) => r.always) && (typed || routed) && (
          <p className="text-muted-foreground px-2 py-3 text-xs">{shown.empty ?? "Nothing found."}</p>
        )}
        {groups.map(({ name, rows: inGroup }) => (
          <CommandGroup key={name || "all"} heading={name || undefined} className="p-0 [&_[cmdk-group-heading]]:text-[11px]">
            {inGroup.map((choice) => (
              <Row key={choice.id} choice={choice} showGroup={typed} onPick={onPick} />
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      {explain && <p className="text-muted-foreground truncate border-t px-3 py-1.5 text-[11px]">{explain}</p>}
    </Command>
  );
}

function Row({ choice, showGroup, onPick }: { choice: Choice; showGroup: boolean; onPick: (choice: Choice) => void }) {
  const { title, detail, mark, keys = [], page, group, fileIcon } = choice;
  const note = mark ?? (showGroup ? group : undefined);
  return (
    <CommandItem value={choice.id} onSelect={() => onPick(choice)} className="min-h-7 gap-2 px-2 py-1 text-[13px]">
      {fileIcon && <FileIcon name={fileIcon} className="size-3.5 shrink-0" />}
      <span className={cn("truncate", detail && "max-w-[60%] shrink-0")}>{title}</span>
      {detail && <span className="text-muted-foreground min-w-0 truncate text-[11px]">{detail}</span>}
      <span className="ml-auto flex shrink-0 items-center gap-1 pl-2">
        {note && <span className="text-muted-foreground text-[11px]">{note}</span>}
        {keys.map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
        {page && <ChevronRight className="text-muted-foreground size-3.5" />}
      </span>
    </CommandItem>
  );
}

function rank(choices: Choice[], query: string): Choice[] {
  const text = nfc(query.trim());
  if (!text) return choices.slice(0, MAX_ROWS);
  const score = (choice: Choice, index: number): number => {
    // File names can be stored with accents in either Unicode form.
    const title = nfc(choice.title.trim());
    const other = [choice.detail ?? "", ...(choice.keywords ?? [])].map(nfc);
    const found = Math.max(defaultFilter(title, text), defaultFilter(title, text, other) * OTHER_WORDS_WEIGHT);
    // Lists are loaded with the most useful entries first.
    return found && found + EARLIER_BONUS * (1 - index / choices.length);
  };
  const always = choices.filter((c) => c.always);
  const found = choices
    .map((choice, index) => ({ choice, score: choice.always ? 0 : score(choice, index) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_ROWS)
    .map((r) => r.choice);
  return [...found, ...always];
}

function Prompt({ page, onBack, onDone }: { page: PromptPage; onBack?: () => void; onDone: () => void }) {
  const [text, setText] = useState(page.value);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.select(), []);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onDone();
        page.submit(text);
      }}
    >
      <div className="flex h-10 items-center border-b pr-3">
        {onBack && <BackButton onBack={onBack} />}
        <input
          ref={inputRef}
          autoFocus
          value={text}
          aria-label={page.prompt}
          onChange={(e) => setText(e.target.value)}
          className="h-9 min-w-0 flex-1 bg-transparent px-3 text-[13px] outline-none"
        />
        <Kbd>↵</Kbd>
      </div>
      <p className="text-muted-foreground px-3 py-2 text-xs">{page.prompt}</p>
    </form>
  );
}

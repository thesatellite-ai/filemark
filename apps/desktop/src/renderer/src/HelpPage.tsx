import { Check, Copy, FolderOpen, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { StorageAdapter } from "@filemark/core";
import { MDXViewer } from "@filemark/mdx";
import { getHost } from "@/app/host";
import { MARKDOWN_EXAMPLES } from "@/app/markdownExamples";
import { useSettings } from "@/app/settings";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { LINKS } from "@/lib/links";
import { cn } from "@/lib/utils";
import { HELP } from "../../cli/help";
import { attempt, bridge } from "./bridge";
import { allCommands, GROUPS, titleOf } from "./commands";
import { TIPS } from "./helpTips";
import { keysOf } from "./keys";
import { useWindow, type HelpTopic } from "./windowState";

const TOPICS: { id: HelpTopic; title: string }[] = [
  { id: "shortcuts", title: "Keyboard shortcuts" },
  { id: "tips", title: "Good to know" },
  { id: "cli", title: "Command line" },
  { id: "markdown", title: "What markdown can show" },
  { id: "about", title: "About" },
];

/** True when every typed word is somewhere in the texts. */
type Matches = (...texts: (string | undefined)[]) => boolean;

function matcher(query: string): Matches {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (...texts) => {
    const all = texts.join(" ").toLowerCase();
    return words.every((word) => all.includes(word));
  };
}

/** Everything about the app on one page, with a search field on top. */
export function HelpPage({ topic }: { topic?: HelpTopic }) {
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const matches = useMemo(() => matcher(query), [query]);

  const goTo = (id: HelpTopic): void => {
    setQuery("");
    requestAnimationFrame(() => scrollRef.current?.querySelector(`[data-topic="${id}"]`)?.scrollIntoView({ block: "start" }));
  };
  useEffect(() => {
    if (topic) goTo(topic);
  }, [topic]);

  const sections: Record<HelpTopic, ReactNode> = {
    shortcuts: <Shortcuts matches={matches} />,
    tips: <Tips matches={matches} />,
    cli: <CommandLine matches={matches} />,
    markdown: <Markdown matches={matches} />,
    about: <About matches={matches} />,
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b py-2 pr-12 pl-4">
        <div className="flex h-7 min-w-40 flex-1 items-center gap-2">
          <Search className="text-muted-foreground size-4 shrink-0" />
          <input
            autoFocus
            value={query}
            placeholder="Search help…"
            aria-label="Search help"
            onChange={(e) => {
              setQuery(e.target.value);
              scrollRef.current?.scrollTo({ top: 0 });
            }}
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none"
          />
        </div>
        <nav className="flex flex-wrap gap-0.5">
          {TOPICS.map(({ id, title }) => (
            <button
              key={id}
              type="button"
              onClick={() => goTo(id)}
              className="text-muted-foreground hover:bg-accent hover:text-foreground h-6 rounded-sm px-1.5 text-xs"
            >
              {title}
            </button>
          ))}
        </nav>
      </div>
      <div ref={scrollRef} className="group/help min-h-0 flex-1 overflow-y-auto px-4 pb-6 text-[13px]">
        {TOPICS.map(({ id, title }) => (
          // A section without a match has no [data-hit] in it and disappears.
          <section key={id} data-topic={id} className="hidden pt-5 has-[[data-hit]]:block">
            <h2 className="mb-2 text-sm font-semibold">{title}</h2>
            {sections[id]}
          </section>
        ))}
        <p className="text-muted-foreground hidden py-8 text-center text-xs group-[:not(:has([data-hit]))]/help:block">Nothing in the help matches that.</p>
      </div>
    </>
  );
}

function Shortcuts({ matches }: { matches: Matches }) {
  // The list follows the user's own keys.
  useSettings((s) => s.settings);
  return (
    <div className="columns-1 gap-x-8 sm:columns-2">
      {GROUPS.map((group) => {
        const rows = allCommands().flatMap((command) => {
          if (command.group !== group) return [];
          const title = titleOf(command).replace("…", "");
          const keys = keysOf(command);
          const off = keys.length === 0 && (command.shortcut !== undefined || (command.codes?.length ?? 0) > 0);
          if (keys.length === 0 && !off) return [];
          return matches(title, group, ...(command.keywords ?? []), ...keys) ? [{ id: command.id, title, keys, off }] : [];
        });
        if (rows.length === 0) return null;
        return (
          <div key={group} data-hit className="mb-3 break-inside-avoid">
            <h3 className="text-muted-foreground mb-1 text-[11px] font-medium">{group}</h3>
            {rows.map(({ id, title, keys, off }) => (
              <div key={id} className="flex min-h-6 items-center justify-between gap-3">
                <span>{title}</span>
                <span className="flex shrink-0 gap-1">
                  {off && <span className="text-muted-foreground text-[11px]">no key</span>}
                  {keys.map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                </span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Tips({ matches }: { matches: Matches }) {
  return (
    <dl className="flex flex-col gap-2.5">
      {TIPS.filter((tip) => matches(tip.title, tip.text)).map((tip) => (
        <div key={tip.title} data-hit>
          <dt className="font-medium">{tip.title}</dt>
          <dd className="text-muted-foreground max-w-[75ch]">{tip.text}</dd>
        </div>
      ))}
    </dl>
  );
}

function CommandLine({ matches }: { matches: Matches }) {
  return (
    <div className="flex flex-col gap-4">
      {Object.entries(HELP)
        .filter(([name, h]) => matches("command line terminal", name, h.usage, h.summary, ...(h.details ?? []), ...h.examples))
        .map(([name, h]) => (
          <div key={name} data-hit>
            <h3 className="font-medium">{h.summary}</h3>
            <p className="text-muted-foreground font-mono text-[11px] break-words">{h.usage}</p>
            {h.details && (
              <ul className="text-muted-foreground mt-0.5 text-xs">
                {h.details.map((line) => (
                  <li key={line}>{line.replace(/^(--\S+(?: [A-Z]+)?)\s+|\s{2,}/, "$1: ")}</li>
                ))}
              </ul>
            )}
            <div className="mt-1 flex flex-col gap-1">
              {h.examples.map((example) => (
                <CopyLine key={example} text={example} />
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}

function CopyLine({ text }: { text: string }) {
  return (
    <div className="bg-muted flex h-7 items-center gap-2 rounded-md pr-1 pl-2">
      <code className="min-w-0 flex-1 truncate font-mono text-xs" title={text}>
        {text}
      </code>
      <CopyButton text={text} />
    </div>
  );
}

const COPIED_MS = 1500;

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : `Copy ${text}`}
      title={copied ? "Copied" : "Copy"}
      onClick={() => {
        void attempt(
          navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), COPIED_MS);
          }),
        );
      }}
      className="text-muted-foreground hover:bg-background hover:text-foreground flex size-5 shrink-0 items-center justify-center rounded-sm"
    >
      <Icon className="size-3.5" />
    </button>
  );
}

function Markdown({ matches }: { matches: Matches }) {
  return (
    <div className="flex flex-col gap-5">
      {MARKDOWN_EXAMPLES.filter((e) => matches("markdown", e.title, e.source)).map(({ title, source }, i) => (
        <div key={title} data-hit>
          <div className="mb-1 flex items-center justify-between">
            <h3 className="font-medium">{title}</h3>
            <CopyButton text={source} />
          </div>
          <div className="grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <pre className="bg-muted max-h-80 overflow-auto rounded-md p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap">{source}</pre>
            <WhenSeen>
              <Rendered name={`example-${i}`} source={source} />
            </WhenSeen>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Diagrams and charts are slow to draw, so each one waits until it is near. */
function WhenSeen({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setSeen(true), { rootMargin: "300px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={ref} data-toc="closed" className={cn("min-w-0 overflow-x-auto rounded-md border", !seen && "min-h-32")}>
      {seen && children}
    </div>
  );
}

/** Ticked boxes in the examples are forgotten when the help closes. */
function memoryStorage(): StorageAdapter {
  const values = new Map<string, unknown>();
  return {
    get: async <T,>(key: string) => (values.get(key) ?? null) as T | null,
    set: async (key, value) => void values.set(key, value),
    delete: async (key) => void values.delete(key),
  };
}

function Rendered({ name, source }: { name: string; source: string }) {
  const [storage] = useState(memoryStorage);
  return (
    <div className="[&_.fv-mdx-body]:!max-w-none [&_.fv-mdx-body]:!p-3 [&_.fv-mdx-body]:!text-[13px]">
      <MDXViewer content={source} file={{ id: `help:${name}`, name: `${name}.md`, ext: "md" }} storage={storage} />
    </div>
  );
}

function About({ matches }: { matches: Matches }) {
  const [folder, setFolder] = useState("");
  useEffect(() => void bridge.dataFolder().then(setFolder), []);
  const { openExternal, version } = getHost();
  if (!matches("about version data folder storage website report an issue support", folder)) return null;
  return (
    <div data-hit className="flex flex-col gap-2">
      <p>
        Filemark {version()}. <span className="text-muted-foreground">It only reads your files. It never changes them.</span>
      </p>
      <div>
        <p>Filemark keeps its own data (projects, tabs, stars, settings, revisions) in this folder:</p>
        <p className="text-muted-foreground font-mono text-[11px] break-all">{folder}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => void attempt(bridge.showDataFolder())}>
          <FolderOpen className="size-3.5" />
          Show in Finder
        </Button>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openExternal(LINKS.issues)}>
          Report an issue
        </Button>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openExternal(LINKS.website)}>
          Website
        </Button>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => useWindow.getState().show({ kind: "settings", section: "shortcuts" })}>
          Change keyboard shortcuts
        </Button>
      </div>
    </div>
  );
}

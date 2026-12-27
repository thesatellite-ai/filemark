import { BookOpen, Check, ChevronRight, Copy, FolderOpen, Keyboard, Pencil, Play, Printer, Search, X } from "lucide-react";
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
import type { SectionId } from "@/options/OptionsApp";
import type { CommandData } from "../../cli/help";
import { FEATURE_AREAS, FEATURES, type Feature } from "../../shared/features";
import { prettyKey } from "../../shared/features/keys";
import { keyOrText, matcher, type Matches } from "../../shared/features/search";
import { guidePlace } from "../../shared/guideNames";
import { findGuides } from "../../shared/guides";
import { attempt, bridge } from "./bridge";
import {
  commandsOf,
  featureScore,
  placeKeys,
  rankedCommands,
  rankedFeatures,
  rankedShortcuts,
  SEARCH_TOPICS,
  shortcutRows,
  shownKeys,
  TOPICS,
  type Section,
  type ShortcutRow,
} from "./helpSearch";
import { commandById, runCommand, titleOf, type Command } from "./commands";
import { useLibrary } from "@/app/store";
import { appViewOfId } from "../../shared/pages";
import { systemNotes } from "./groupKeys";
import { tabsByUse } from "./TabSwitcher";
import { keyLabel } from "./keys";
import { BROWSER_ONLY } from "./settingsSections";
import { useWindow, type HelpTopic } from "./windowState";

/** Fits everything: the full page, shown while nothing is searched. */
const EVERYTHING = matcher("");

/** Everything about the app on one page, with a search field on top. */
/** `request` goes up each time the topic is asked for again. `only`: one
 *  section, without the list of topics (the Shortcuts tab). */
export function HelpPage({ topic, request = 0, only }: { topic?: HelpTopic; request?: number; only?: Section }) {
  const [query, setQuery] = useState("");
  const [pressed, setPressed] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fullRef = useRef<HTMLDivElement>(null);
  // Keys changed in Settings show changed here at once.
  const settings = useSettings((s) => s.settings);
  const searching = query.trim() !== "" || pressed !== null;
  const matches = useMemo(() => keyOrText(query, pressed ?? undefined, shortcutRows().flatMap((r) => r.keys)), [query, pressed]);
  // The full page is made once and only hidden while searching, so clearing the
  // field shows it again without drawing it anew. Made again when keys change.
  const full = useMemo(() => <Sections matches={EVERYTHING} searching={false} only={only} />, [settings, only]);

  const goTo = (id: HelpTopic): void => {
    setQuery("");
    setPressed(null);
    const target = id === "tips" ? "features" : id;
    requestAnimationFrame(() => fullRef.current?.querySelector(`[data-topic="${target}"]`)?.scrollIntoView({ block: "start" }));
  };
  useEffect(() => {
    if (topic) goTo(topic);
  }, [topic, request]);

  return (
    <>
      <div className="@container flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b px-4 py-2">
        <div className="flex h-7 min-w-48 flex-1 items-center gap-2">
          <Search className="text-muted-foreground size-4 shrink-0" />
          {pressed && (
            <span className="bg-muted flex h-5 shrink-0 items-center gap-0.5 rounded-sm pl-1.5 text-xs font-medium">
              {pressed}
              <button type="button" aria-label="Clear the key" title="Clear the key" onClick={() => setPressed(null)} className="text-muted-foreground hover:text-foreground flex size-5 items-center justify-center">
                <X className="size-3" />
              </button>
            </span>
          )}
          <input
            ref={inputRef}
            autoFocus
            value={query}
            placeholder={listening ? "Press the keys…" : only ? "Search keys…" : "Search guides, features, keys and commands…"}
            aria-label="Search help"
            onChange={(e) => {
              setQuery(e.target.value);
              scrollRef.current?.scrollTo({ top: 0 });
            }}
            onKeyDown={(e) => {
              if (e.key === "Backspace" && query === "" && pressed) setPressed(null);
            }}
            className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none"
          />
          <KeyButton
            listening={listening}
            onListen={setListening}
            onKey={(key) => {
              setPressed(key);
              scrollRef.current?.scrollTo({ top: 0 });
              inputRef.current?.focus();
            }}
          />
        </div>
        <nav className={cn("flex flex-wrap gap-0.5", only && "hidden")} aria-label="Help topics">
          {TOPICS.map(({ id, title }) => (
            <button key={id} type="button" onClick={() => goTo(id)} className="text-muted-foreground hover:bg-accent hover:text-foreground h-6 rounded-sm px-1.5 text-xs">
              {title}
            </button>
          ))}
        </nav>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 text-[13px]">
        <div ref={fullRef} className={cn(searching && "hidden")}>
          {full}
        </div>
        {searching && (
          <div className="group/help">
            <Sections matches={matches} query={query} searching only={only} />
            <p className="text-muted-foreground hidden py-8 text-center text-xs group-[:not(:has([data-hit]))]/help:block">
              Nothing in the help fits that. Try fewer words, or open the command palette (⇧⌘P) and type there.
            </p>
          </div>
        )}
      </div>
    </>
  );
}

/** Every section; one without a match has no [data-hit] in it and disappears. */
function Sections({ matches, query = "", searching, only }: { matches: Matches; query?: string; searching: boolean; only?: Section }) {
  const parts: Record<Section, ReactNode> = {
    guides: <Guides matches={matches} searching={searching} />,
    features: <Features matches={matches} query={query} searching={searching} />,
    shortcuts: <Shortcuts matches={matches} />,
    cli: <CommandLine matches={matches} query={query} searching={searching} />,
    markdown: <Markdown matches={matches} />,
    new: <WhatIsNew matches={matches} searching={searching} />,
    about: <About matches={matches} />,
  };
  return (searching ? SEARCH_TOPICS : TOPICS).filter(({ id }) => !only || id === only).map(({ id, title }) => (
    <section key={id} data-topic={id} className="hidden pt-5 has-[[data-hit]]:block">
      <h2 className="mb-2 text-sm font-semibold">{title}</h2>
      {parts[id]}
    </section>
  ));
}

const MODIFIERS = new Set(["Meta", "Control", "Alt", "Shift", "CapsLock", "Fn"]);

/** Click, then press keys: the help shows what they do. Esc stops without a key. */
function KeyButton({ listening, onListen, onKey }: { listening: boolean; onListen: (on: boolean) => void; onKey: (key: string) => void }) {
  useEffect(() => {
    if (!listening) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (MODIFIERS.has(e.key)) return;
      // Before the window's keys and the dialog's Esc.
      e.preventDefault();
      e.stopImmediatePropagation();
      onListen(false);
      if (e.key === "Escape" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) return;
      const code = `${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${e.metaKey ? "Mod+" : ""}${e.code}`;
      onKey(prettyKey(code, keyLabel));
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [listening, onListen, onKey]);
  return (
    <button
      type="button"
      aria-pressed={listening}
      aria-label="Search by pressing keys"
      title={listening ? "Press the keys now. Esc stops." : "Search by pressing keys"}
      onClick={() => onListen(!listening)}
      className={cn(
        "text-muted-foreground hover:bg-accent hover:text-foreground flex h-6 shrink-0 items-center gap-1 rounded-sm px-1.5 text-xs",
        listening && "bg-accent text-foreground",
      )}
    >
      <Keyboard className="size-3.5" />
      <span className="hidden @xl:inline">{listening ? "Press keys…" : "Keys"}</span>
    </button>
  );
}

/** Runs a palette command on the file used before, as Help is a tab of its own. */
function tryCommand(command: Command): void {
  const file = tabsByUse().find((id) => !appViewOfId(id));
  void (file ? useLibrary.getState().setActive(file) : Promise.resolve()).then(() => runCommand(command));
}

const SETTING_SECTIONS: Record<string, SectionId> = { shortcuts: "shortcuts", json: "json", formats: "formats", sidebar: "sidebar" };

/** The Settings section of a setting, when the Settings page has one for it. */
function sectionOf(setting: string): SectionId | undefined {
  const section = SETTING_SECTIONS[setting.split(".")[0]!];
  return section && !BROWSER_ONLY.includes(section) ? section : undefined;
}

const openGuide = (place: string): void => {
  const at = guidePlace(place);
  if (at) useWindow.getState().show({ kind: "guide", ...at });
};

/** The text of a guide without its markdown marks. */
const plain = (markdown: string): string => markdown.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*`]/g, "");

/** How many parts of a guide a search shows; the guide itself has the rest. */
const SHOWN_PARTS = 4;

/** The how-to guides; while searching, the parts of them that fit. */
function Guides({ matches, searching }: { matches: Matches; searching: boolean }) {
  const found = findGuides(matches);
  if (found.length === 0) return null;
  return (
    <div data-hit className="@container">
      <div className={searching ? "divide-y" : "grid grid-cols-1 gap-x-6 @xl:grid-cols-2"}>
      {found.map(({ guide, sections }) => (
        <div key={guide.name} className="py-1.5">
          <GuideLink place={guide.name} title={guide.title} strong />
          <p className="text-muted-foreground max-w-[75ch] text-xs">{plain(guide.summary)}</p>
          {searching && sections.length > 0 && (
            <div className="mt-0.5 flex flex-wrap gap-x-3">
              {sections.slice(0, SHOWN_PARTS).map((s) => (
                <GuideLink key={s.slug} place={`${guide.name}#${s.slug}`} title={s.title} />
              ))}
            </div>
          )}
        </div>
      ))}
      </div>
    </div>
  );
}

function GuideLink({ place, title, strong = false }: { place: string; title: string; strong?: boolean }) {
  return (
    <button type="button" data-guide-link={place} onClick={() => openGuide(place)} className={cn("w-fit rounded-sm text-left hover:underline", strong ? "font-medium" : "text-primary text-xs")}>
      {title}
    </button>
  );
}

function Features({ matches, query = "", searching }: { matches: Matches; query?: string; searching: boolean }) {
  // While searching, the best fits come first, each with its area.
  if (searching) {
    const ranked = rankedFeatures(matches, query);
    if (ranked.length === 0) return null;
    return (
      <div data-hit className="divide-y">
        {ranked.map((f) => (
          <FeatureRow key={f.id} feature={f} showArea />
        ))}
      </div>
    );
  }
  const areas = FEATURE_AREAS.filter((area) => FEATURES.some((f) => f.area === area));
  return (
    <div className="flex flex-col gap-4">
      {areas.map((area) => (
        <div key={area} data-hit>
          <h3 className="text-muted-foreground mb-1 text-[11px] font-medium tracking-wide uppercase">{area}</h3>
          <div className="divide-y">
            {FEATURES.filter((f) => f.area === area)
              .map((f) => (
                <FeatureRow key={f.id} feature={f} />
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function FeatureRow({ feature, showArea = false }: { feature: Feature; showArea?: boolean }) {
  const commands = commandsOf(feature);
  const keyed = commands.map((c) => ({ command: c, ...shownKeys(c) })).filter((k) => k.keys.length > 0);
  // Commands with a key are shown with it; the rest are in the palette only.
  const unkeyed = commands.filter((c) => !keyed.some((k) => k.command === c));
  const tryIt = feature.tryIt ? commandById(feature.tryIt) : undefined;
  const canTry = tryIt !== undefined && (tryIt.when?.() ?? true);
  return (
    <div className="flex flex-col gap-1 py-2.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="font-medium">
            {feature.title}
            {showArea && <span className="text-muted-foreground ml-2 text-[11px] font-normal">{feature.area}</span>}
            {feature.since && <span className="text-primary ml-2 text-[11px] font-normal">new in {feature.since}</span>}
          </h4>
          <p className="text-muted-foreground max-w-[75ch]">{feature.text}</p>
          {systemNotes(feature.settings).map((note) => (
            <p key={note} className="mt-1 max-w-[75ch] text-[12px] font-medium text-amber-600 dark:text-amber-400" data-system-note>
              {note}
            </p>
          ))}
        </div>
        <Button variant="ghost" size="sm" className="text-muted-foreground h-6 shrink-0 gap-1 px-2 text-xs" title={`How to: ${feature.title}`} data-guide-link={feature.guide} onClick={() => openGuide(feature.guide)}>
          <BookOpen className="size-3" />
          Guide
        </Button>
        {tryIt && (
          <Button
            variant="outline"
            size="sm"
            className="h-6 shrink-0 gap-1 px-2 text-xs"
            disabled={!canTry}
            title={canTry ? `${titleOf(tryIt).replace(/…$/, "")}, after Help closes` : "Not possible right now, for example with no file open"}
            onClick={() => tryCommand(tryIt)}
          >
            <Play className="size-3" />
            Try it
          </Button>
        )}
      </div>
      <dl className="text-muted-foreground grid max-w-[75ch] grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs">
        {feature.mouse && <Detail term="Mouse">{feature.mouse}</Detail>}
        {(keyed.length > 0 || (feature.keys?.length ?? 0) > 0) && (
          <Detail term="Keys">
            <span className="flex flex-wrap gap-x-3 gap-y-1">
              {keyed.map(({ command, keys, changed }) => (
                <span key={command.id} className="inline-flex items-center gap-1">
                  <Kbd>{keys[0]}</Kbd>
                  {titleOf(command).replace(/…$/, "")}
                  {changed && <span className="text-primary">(yours)</span>}
                </span>
              ))}
              {feature.keys?.map((k) => (
                <span key={k.keys} className="inline-flex items-center gap-1">
                  {placeKeys(k.keys).map((key) => (
                    <Kbd key={key}>{key}</Kbd>
                  ))}
                  {k.does}
                </span>
              ))}
            </span>
          </Detail>
        )}
        {unkeyed.length > 0 && (
          <Detail term="Palette">
            {unkeyed.map((c) => titleOf(c).replace(/…$/, "")).join(" · ")}
          </Detail>
        )}
        {(feature.cli?.length ?? 0) > 0 && (
          <Detail term="Terminal">
            <span className="font-mono text-[11px]">{feature.cli!.map((c) => `filemark ${c}`).join(" · ")}</span>
          </Detail>
        )}
        {(feature.settings?.length ?? 0) > 0 && (
          <Detail term="Settings">
            <SettingLinks names={feature.settings!} />
          </Detail>
        )}
      </dl>
    </div>
  );
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-foreground/70">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/** Many settings of one kind read as one link: "shortcuts.* (12)". */
function SettingLinks({ names }: { names: string[] }) {
  const kinds = [...new Set(names.map((n) => n.split(".")[0]!))];
  return (
    <span className="flex flex-wrap gap-x-2">
      {kinds.map((kind) => {
        // A setting without a dot ("breadcrumbs") is a kind of its own.
        const own = names.filter((n) => n === kind || n.startsWith(`${kind}.`));
        const label = own.length > 3 ? `${kind}.* (${own.length})` : own.join(", ");
        const section = sectionOf(own[0]!);
        return section ? (
          <button
            key={kind}
            type="button"
            title={`Open Settings: ${own.join(", ")}`}
            onClick={() => useWindow.getState().show({ kind: "settings", section })}
            className="hover:text-foreground font-mono text-[11px] underline decoration-dotted underline-offset-2"
          >
            {label}
          </button>
        ) : (
          <span key={kind} className="font-mono text-[11px]" title={`filemark settings set ${own[0]} VALUE`}>
            {label}
          </span>
        );
      })}
    </span>
  );
}

const sheetText = (rows: ShortcutRow[]): string =>
  [...new Set(rows.map((r) => r.area))]
    .map((area) => [area, ...rows.filter((r) => r.area === area).map((r) => `  ${(r.off ? "off" : r.keys.join(" ")).padEnd(10)}  ${r.title}`)].join("\n"))
    .join("\n\n");

function Shortcuts({ matches }: { matches: Matches }) {
  const rows = rankedShortcuts(matches);
  // Areas in the order of their best key, so what was searched for comes first.
  const areas = [...new Set(rows.map((r) => r.area))];
  if (rows.length === 0) return null;
  return (
    <div data-hit data-print-sheet>
      <div className="mb-2 flex flex-wrap items-center gap-2 print:hidden">
        <p className="text-muted-foreground min-w-56 flex-1 text-xs">
          Only the keys marked <Pencil className="inline size-3 align-[-1px]" aria-label="can be changed" /> can be changed: click one to change it in Settings. The others are fixed. Keys without ⌘ work while you are not typing in a field.
        </p>
        <CopyButton text={sheetText(rows)} label="Copy all" />
        <button
          type="button"
          title="Print the shortcuts"
          aria-label="Print the shortcuts"
          onClick={printSheet}
          className="text-muted-foreground hover:bg-accent hover:text-foreground flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs"
        >
          <Printer className="size-3.5" />
          Print
        </button>
      </div>
      <div className="@container">
      <div className="columns-1 gap-x-8 @xl:columns-2">
        {areas.map((area) => (
          <div key={area} className="mb-3 break-inside-avoid">
            <h3 className="text-muted-foreground mb-1 text-[11px] font-medium tracking-wide uppercase">{area}</h3>
            {rows
              .filter((r) => r.area === area)
              .map((r) => {
                const changeable = r.command?.shortcut !== undefined;
                return (
                  <button
                    key={r.id}
                    type="button"
                    disabled={!changeable}
                    onClick={() => useWindow.getState().show({ kind: "settings", section: "shortcuts", shortcut: r.command!.shortcut })}
                    title={changeable ? "Change this key: Settings waits for the new one (Esc keeps it)" : "This key can't be changed"}
                    className={cn("flex min-h-6 w-full items-center justify-between gap-3 rounded-sm px-1 text-left", changeable && "hover:bg-accent")}
                  >
                    <span className={cn("min-w-0", r.off && "text-muted-foreground line-through")}>{r.title}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {changeable && <Pencil className="text-muted-foreground size-3" aria-label="can be changed" />}
                      {r.changed && !r.off && <span className="text-primary text-[11px]">yours</span>}
                      {r.off && <span className="text-muted-foreground text-[11px]">turned off</span>}
                      {r.keys.map((key) => (
                        <Kbd key={key}>{key}</Kbd>
                      ))}
                    </span>
                  </button>
                );
              })}
          </div>
        ))}
      </div>
      </div>
    </div>
  );
}

/** Prints the shortcut sheet only. */
function printSheet(): void {
  const style = document.createElement("style");
  style.textContent = "@media print { body * { visibility: hidden !important } [data-print-sheet], [data-print-sheet] * { visibility: visible !important } [data-print-sheet] { position: absolute; inset: 0 auto auto 0; width: 100% } }";
  document.head.append(style);
  window.addEventListener("afterprint", () => style.remove(), { once: true });
  window.print();
}

/** Made from the same descriptions as `filemark help`, so the two can't disagree. */
function CommandLine({ matches, query, searching }: { matches: Matches; query: string; searching: boolean }) {
  const [commands, setCommands] = useState<CommandData[]>([]);
  useEffect(() => {
    void loadCommandHelp().then(setCommands);
  }, []);
  const intro = matches(["command line terminal json help exit codes"]);
  const shownCommands = rankedCommands(commands, matches, query);
  // Areas in the order of their best command.
  const areas = [...new Set(shownCommands.map((c) => c.area))];
  return (
    <div className="flex flex-col gap-5">
      <p className={cn("text-muted-foreground max-w-[75ch]", searching && !intro && "hidden")} data-hit={intro || undefined}>
        Every command takes --json and -h. Exit codes: 0 done, 1 failed, 2 wrong usage. All of it as data: <code className="font-mono text-xs">filemark help --json</code>
      </p>
      {areas.map((area) => {
        const shown = shownCommands.filter((c) => c.area === area);
        return (
          <div key={area} data-hit>
            <h3 className="text-muted-foreground mb-1.5 text-[11px] font-medium tracking-wide uppercase">{area}</h3>
            <div className="flex flex-col gap-3">
              {shown.map((c) =>
                searching ? (
                  <ShortCommand key={c.name} command={c} />
                ) : (
                <div key={c.name}>
                  <h4 className="font-medium">
                    <span className="font-mono text-xs">{c.name}</span> <span className="text-muted-foreground font-normal">· {c.summary}</span>
                  </h4>
                  <p className="text-muted-foreground font-mono text-[11px] break-words">{c.usage}</p>
                  {(c.args.length > 0 || c.options.length > 0 || c.details.length > 0) && (
                    <ul className="text-muted-foreground mt-0.5 text-xs">
                      {c.args.map((a) => (
                        <li key={a.name}>
                          <span className="text-foreground font-mono">{a.name}</span>: {a.summary}
                        </li>
                      ))}
                      {c.options.map((o) => (
                        <li key={o.name}>
                          <span className="text-foreground font-mono">
                            --{o.name}
                            {o.value ? ` ${o.value}` : ""}
                          </span>
                          : {o.summary}
                        </li>
                      ))}
                      {c.details.map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-1 flex flex-col gap-1">
                    {c.examples.map((example) => (
                      <CopyLine key={example} text={example} />
                    ))}
                  </div>
                </div>
                ),
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

let commandHelp: Promise<CommandData[]> | undefined;
/** The terminal commands, asked for once: the full page and the results both show them. */
const loadCommandHelp = (): Promise<CommandData[]> => (commandHelp ??= attempt(bridge.commandHelp()).then((list) => list ?? []));

/** One row while searching: name, summary and the first example; it opens to the rest. */
function ShortCommand({ command: c }: { command: CommandData }) {
  const [open, setOpen] = useState(false);
  const more = c.args.length + c.options.length + c.details.length + c.examples.length - 1 > 0;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        disabled={!more}
        onClick={() => setOpen(!open)}
        title={more ? (open ? "Hide the options and notes" : "Show the options and notes") : undefined}
        className="flex w-full items-center gap-1 rounded-sm text-left enabled:hover:bg-accent"
      >
        <ChevronRight className={cn("text-muted-foreground size-3 shrink-0 transition-transform", open && "rotate-90", !more && "invisible")} />
        <span className="font-mono text-xs">{c.name}</span>
        <span className="text-muted-foreground min-w-0 truncate">· {c.summary}</span>
      </button>
      <div className="mt-1 pl-4">
        {open ? (
          <>
            <p className="text-muted-foreground font-mono text-[11px] break-words">{c.usage}</p>
            <ul className="text-muted-foreground my-0.5 text-xs">
              {c.args.map((a) => (
                <li key={a.name}>
                  <span className="text-foreground font-mono">{a.name}</span>: {a.summary}
                </li>
              ))}
              {c.options.map((o) => (
                <li key={o.name}>
                  <span className="text-foreground font-mono">
                    --{o.name}
                    {o.value ? ` ${o.value}` : ""}
                  </span>
                  : {o.summary}
                </li>
              ))}
              {c.details.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <div className="flex flex-col gap-1">
              {c.examples.map((example) => (
                <CopyLine key={example} text={example} />
              ))}
            </div>
          </>
        ) : (
          c.examples[0] && <CopyLine text={c.examples[0]} />
        )}
      </div>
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

function CopyButton({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      aria-label={copied ? "Copied" : label ?? `Copy ${text}`}
      title={copied ? "Copied" : label ?? "Copy"}
      onClick={() => {
        void attempt(
          navigator.clipboard.writeText(text).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), COPIED_MS);
          }),
        );
      }}
      className={cn(
        "text-muted-foreground hover:bg-background hover:text-foreground flex h-5 shrink-0 items-center justify-center gap-1 rounded-sm",
        label ? "hover:bg-accent h-6 px-1.5 text-xs" : "w-5",
      )}
    >
      <Icon className="size-3.5" />
      {label && (copied ? "Copied" : label)}
    </button>
  );
}

function Markdown({ matches }: { matches: Matches }) {
  return (
    <div className="flex flex-col gap-5">
      {MARKDOWN_EXAMPLES.filter((e) => matches(["markdown writing documents component", e.title, e.source])).map(({ title, source }, i) => (
        <div key={title} data-hit className="@container">
          <div className="mb-1 flex items-center justify-between">
            <h3 className="font-medium">{title}</h3>
            <CopyButton text={source} />
          </div>
          <div className="grid gap-2 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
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

/** The features of each version, newest first. */
function WhatIsNew({ matches, searching }: { matches: Matches; searching: boolean }) {
  // While searching it would repeat the features found above.
  if (searching) return null;
  const versions = [...new Set(FEATURES.flatMap((f) => f.since ?? []))].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  return (
    <div className="flex flex-col gap-3">
      {versions.map((version) => {
        const shown = FEATURES.filter((f) => f.since === version && featureScore(f, matches) > 0);
        if (shown.length === 0) return null;
        return (
          <div key={version} data-hit>
            <h3 className="text-muted-foreground mb-1 text-[11px] font-medium tracking-wide uppercase">Version {version}</h3>
            <ul className="flex flex-col gap-1">
              {shown.map((f) => (
                <li key={f.id} className="max-w-[75ch]">
                  <span className="font-medium">{f.title}.</span> <span className="text-muted-foreground">{f.text}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function About({ matches }: { matches: Matches }) {
  const [folder, setFolder] = useState("");
  useEffect(() => void bridge.dataFolder().then(setFolder), []);
  const { openExternal, version } = getHost();
  if (!matches(["about version data folder storage website report an issue support licence license notices libraries elkjs mermaid", folder])) return null;
  return (
    <div data-hit className="flex flex-col gap-2">
      <p>
        Filemark {version()}. <span className="text-muted-foreground">A file opens for reading; Filemark changes it only when you do something that writes, such as Save, Rename or Delete.</span>
      </p>
      <div>
        <p>Filemark keeps its own data (projects, tabs, stars, settings, revisions) in this folder:</p>
        <p className="text-muted-foreground font-mono text-[11px] break-all">{folder}</p>
      </div>
      <p className="text-muted-foreground">Diagrams use elkjs (licence EPL-2.0, source: github.com/kieler/elkjs).</p>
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
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => openExternal(LINKS.notices)}>
          Library licences
        </Button>
        <Button variant="outline" size="sm" className="h-7 text-xs" onClick={() => useWindow.getState().show({ kind: "settings", section: "shortcuts" })}>
          Change keyboard shortcuts
        </Button>
      </div>
    </div>
  );
}

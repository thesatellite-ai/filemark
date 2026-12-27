import { ArrowLeft, BookOpen, FileDiff, GitCompare, Inbox, Keyboard, LifeBuoy, Settings, SpellCheck } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { create } from "zustand";
import type { PageParts } from "@/app/host";
import type { ShortcutId } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import { OptionsPanel, type SectionId } from "@/options/OptionsApp";
import { GUIDE_TITLES, type GuideId } from "../../shared/guideNames";
import { appViewName, appViewOfId, changesName, compareName, guideTabId, PAGES, pathOfId, pageTabId, type PageId } from "../../shared/pages";
import { CompareTab } from "./editor/CompareView";
import { GuideView, type GuideAsk } from "./GuideView";
import { HelpPage } from "./HelpPage";
import { ChangesTab } from "./review/ChangesTab";
import { CheckPage } from "./review/CheckPage";
import { NeedsPage } from "./review/NeedsPage";
import { BROWSER_ONLY } from "./settingsSections";
import { showTab } from "./split";
import { handlePages, useWindow, type HelpTopic, type PageRequest } from "./windowState";

/**
 * Settings, Help and the other pages as tabs, like in VS Code: they stay
 * open while you try something, can sit on the other side, be pinned or moved
 * to a group, and come back after a restart (shared/pages.ts says how they are
 * kept). In the window without a project they take the window instead.
 */

interface PagesState {
  /** Where Settings opens; `n` goes up for each request that asks for a place. */
  settings: { section?: SectionId; shortcut?: ShortcutId; n: number };
  help: { topic?: HelpTopic; n: number };
  /** The heading a guide was last opened at. */
  guide: GuideAsk;
  /** The tab id of the page or guide that fills the window without a project, if any. */
  startPage: string | null;
}

const usePages = create<PagesState>(() => ({ settings: { n: 0 }, help: { n: 0 }, guide: { n: 0 }, startPage: null }));

const ICONS: Record<PageId, ComponentType<{ className?: string }>> = { settings: Settings, help: LifeBuoy, shortcuts: Keyboard, needs: Inbox, check: SpellCheck };

const pageOfRequest = (request: Exclude<PageRequest, { kind: "guide" }>): PageId =>
  request.kind !== "help" ? request.kind : request.topic === "shortcuts" ? "shortcuts" : "help";

/** In a project it is a tab, here or on the other side; without one it takes the window. */
function showView(id: string): void {
  if (useWindow.getState().project) void showTab(id);
  else usePages.setState({ startPage: id });
}

function open(request: PageRequest): void {
  if (request.kind === "guide") {
    if (request.heading) usePages.setState((s) => ({ guide: { name: request.name, heading: request.heading, n: s.guide.n + 1 } }));
    return showView(guideTabId(request.name));
  }
  const page = pageOfRequest(request);
  // Only a request for a place shows the page anew; otherwise it stays as it was left.
  if (request.kind === "settings" && (request.section || request.shortcut)) {
    usePages.setState((s) => ({ settings: { section: request.section, shortcut: request.shortcut, n: s.settings.n + 1 } }));
  }
  if (request.kind === "help" && page === "help" && request.topic) usePages.setState((s) => ({ help: { topic: request.topic, n: s.help.n + 1 } }));
  // Opening a page again goes to its tab.
  showView(pageTabId(page));
}

handlePages(open);

function SettingsView() {
  const { section, shortcut, n } = usePages((s) => s.settings);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto" data-page="settings">
      <OptionsPanel key={n} hidden={BROWSER_ONLY} initial={section} capture={shortcut} />
    </div>
  );
}

function HelpView({ page }: { page: "help" | "shortcuts" }) {
  const { topic, n } = usePages((s) => s.help);
  return (
    <div className="flex min-h-0 flex-1 flex-col text-[13px]" data-page={page}>
      {page === "help" ? <HelpPage topic={topic} request={n} /> : <HelpPage only="shortcuts" />}
    </div>
  );
}

function PageView({ page }: { page: PageId }) {
  if (page === "settings") return <SettingsView />;
  if (page === "needs") return <NeedsPage />;
  if (page === "check") return <CheckPage />;
  return <HelpView page={page} />;
}

function GuideTab({ name }: { name: GuideId }) {
  const ask = usePages((s) => s.guide);
  return <GuideView name={name} ask={ask} />;
}

const pathIn = (id: string): string => useLibrary.getState().files[id]?.path ?? pathOfId(id);

/** Pages, compare tabs (editor/compare.ts) and changes tabs (review/). */
export const pageParts: PageParts = {
  tabOf(id) {
    const view = appViewOfId(id);
    if (!view) return null;
    if (view.kind === "page") return { name: PAGES[view.page], Icon: ICONS[view.page] };
    if (view.kind === "guide") return { name: GUIDE_TITLES[view.guide], Icon: BookOpen };
    if (view.kind === "changes") return { name: changesName(view.file), Icon: FileDiff, title: `${pathIn(view.file)}: changes made outside Filemark` };
    const { left, right } = view.pair;
    const title = left ? `${pathIn(left)} ↔ ${pathIn(right)}` : `${pathIn(right)}: the disk's text ↔ yours`;
    return { name: compareName(view.pair), Icon: GitCompare, title };
  },
  View: ({ id, active }) => {
    const view = appViewOfId(id);
    if (!view) return null;
    if (view.kind === "page") return <PageView page={view.page} />;
    if (view.kind === "guide") return <GuideTab key={id} name={view.guide} />;
    return view.kind === "changes" ? <ChangesTab key={id} id={id} /> : <CompareTab id={id} active={active} />;
  },
};

/** In the window without a project: the page, and the way back to the projects. */
export function StartPage({ children }: { children: ReactNode }) {
  const id = usePages((s) => s.startPage);
  if (!id) return <>{children}</>;
  const back = (): void => usePages.setState({ startPage: null });
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(e) => {
        // A field or a key being picked takes Esc first.
        if (e.key === "Escape" && !e.defaultPrevented) back();
      }}
    >
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-[13px]">
        <Button variant="ghost" size="sm" className="h-6 gap-1 px-1.5 text-xs" onClick={back}>
          <ArrowLeft className="size-3.5" />
          Projects
        </Button>
        <span className="font-medium">{appViewName(id)}</span>
      </div>
      <pageParts.View id={id} active />
    </div>
  );
}

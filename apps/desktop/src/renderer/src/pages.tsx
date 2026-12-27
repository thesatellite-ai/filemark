import { ArrowLeft, GitCompare, Keyboard, LifeBuoy, Settings } from "lucide-react";
import type { ComponentType, ReactNode } from "react";
import { create } from "zustand";
import type { PageParts } from "@/app/host";
import type { ShortcutId } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import { OptionsPanel, type SectionId } from "@/options/OptionsApp";
import { appViewOfId, compareName, PAGES, pathOfId, pageTabId, type PageId } from "../../shared/pages";
import { CompareTab } from "./editor/CompareView";
import { HelpPage } from "./HelpPage";
import { BROWSER_ONLY } from "./settingsSections";
import { activeSide, focusSide, otherTabIds } from "./split";
import { handlePages, useWindow, type HelpTopic, type PageRequest } from "./windowState";

/**
 * Settings, Help and its Shortcuts page as tabs, like in VS Code: they stay
 * open while you try something, can sit on the other side, be pinned or moved
 * to a group, and come back after a restart (shared/pages.ts says how they are
 * kept). In the window without a project they take the window instead.
 */

interface PagesState {
  /** Where Settings opens; `n` goes up for each request that asks for a place. */
  settings: { section?: SectionId; shortcut?: ShortcutId; n: number };
  help: { topic?: HelpTopic; n: number };
  /** The page that fills the window without a project, if any. */
  startPage: PageId | null;
}

const usePages = create<PagesState>(() => ({ settings: { n: 0 }, help: { n: 0 }, startPage: null }));

const ICONS: Record<PageId, ComponentType<{ className?: string }>> = { settings: Settings, help: LifeBuoy, shortcuts: Keyboard };

const pageOfRequest = (request: PageRequest): PageId =>
  request.kind === "settings" ? "settings" : request.topic === "shortcuts" ? "shortcuts" : "help";

/** Opening a page again goes to its tab, here or on the other side. */
async function showPageTab(page: PageId): Promise<void> {
  const id = pageTabId(page);
  if (!useLibrary.getState().openTabs.includes(id) && otherTabIds().includes(id)) focusSide(activeSide() === "left" ? "right" : "left");
  await useLibrary.getState().setActive(id);
}

function open(request: PageRequest): void {
  const page = pageOfRequest(request);
  // Only a request for a place shows the page anew; otherwise it stays as it was left.
  if (request.kind === "settings" && (request.section || request.shortcut)) {
    usePages.setState((s) => ({ settings: { section: request.section, shortcut: request.shortcut, n: s.settings.n + 1 } }));
  }
  if (request.kind === "help" && page === "help" && request.topic) usePages.setState((s) => ({ help: { topic: request.topic, n: s.help.n + 1 } }));
  if (useWindow.getState().project) void showPageTab(page);
  else usePages.setState({ startPage: page });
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
  return page === "settings" ? <SettingsView /> : <HelpView page={page} />;
}

const pathIn = (id: string): string => useLibrary.getState().files[id]?.path ?? pathOfId(id);

/** Pages and compare tabs (editor/compare.ts). */
export const pageParts: PageParts = {
  tabOf(id) {
    const view = appViewOfId(id);
    if (!view) return null;
    if (view.kind === "page") return { name: PAGES[view.page], Icon: ICONS[view.page] };
    const { left, right } = view.pair;
    const title = left ? `${pathIn(left)} ↔ ${pathIn(right)}` : `${pathIn(right)}: the disk's text ↔ yours`;
    return { name: compareName(view.pair), Icon: GitCompare, title };
  },
  View: ({ id, active }) => {
    const view = appViewOfId(id);
    if (!view) return null;
    return view.kind === "page" ? <PageView page={view.page} /> : <CompareTab id={id} active={active} />;
  },
};

/** In the window without a project: the page, and the way back to the projects. */
export function StartPage({ children }: { children: ReactNode }) {
  const page = usePages((s) => s.startPage);
  if (!page) return <>{children}</>;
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
        <span className="font-medium">{PAGES[page]}</span>
      </div>
      <PageView page={page} />
    </div>
  );
}

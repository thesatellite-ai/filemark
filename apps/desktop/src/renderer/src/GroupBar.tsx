import { Fragment, useRef, useState, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { ArrowLeft, ArrowLeftRight, ArrowRight, ArrowRightToLine, Check, ChevronDown, Columns2, Copy, FolderOpen, Layers, List, Lock, LockOpen, Pencil, Pin, PinOff, Plus, Save, Trash2, X } from "lucide-react";
import { getHost } from "@/app/host";
import type { TabBarParts } from "@/app/host";
import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverPositioner, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { MENU_LABEL, MENU_POPUP, MENU_ROW, MENU_ROW_ACTIVE, MENU_SEPARATOR, MENU_TITLE } from "@/components/ui/menu-styles";
import { cn } from "@/lib/utils";
import type { TabGroup } from "../../shared/contract";
import { commandById, runCommand, titleOf } from "./commands";
import { groupKey, groupKeysText } from "./groupKeys";
import { shownGroup, useGroups } from "./groupState";
import { copyTabToGroup, moveTabToGroup, openGroup, tabToNewGroup } from "./groups";
import { moveTab, openBeside, useSplit } from "./split";
import { closeOtherTabs, closeTabsToRight, hasTabsToRight, isPreview, keepTab, pinTab } from "./tabActions";
import { TabSwitcher } from "./TabSwitcher";
import { menuFor } from "./tree/fileTree";
import { useWindow } from "./windowState";

/** Runs a palette entry, so the menu and the palette do the same thing. */
function run(id: string): void {
  const command = commandById(id);
  if (command) runCommand(command);
}

const available = (id: string): boolean => {
  const command = commandById(id);
  return command !== undefined && (command.when?.() ?? true);
};

function MenuLabel({ children }: { children: ReactNode }) {
  return <div className={MENU_LABEL}>{children}</div>;
}

function MenuRow({ icon, children, onClick, end }: { icon?: ReactNode; children: ReactNode; onClick: () => void; end?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(MENU_ROW, MENU_ROW_ACTIVE)}
    >
      <span className="text-muted-foreground flex size-4 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {end}
    </button>
  );
}

/** One group in a list: name, lock, number of tabs and its key. */
function GroupRow({ group, number, onPick }: { group: TabGroup; number: number; onPick: () => void }) {
  const current = useGroups((s) => s.current === group.id);
  const shownCount = useLibrary((s) => s.openTabs.length);
  const count = current ? shownCount : group.tabs.length;
  useSettings((s) => s.settings.shortcuts);
  const key = groupKey(number);
  return (
    <MenuRow
      icon={current ? <Check className="text-foreground size-3.5" /> : null}
      onClick={onPick}
      end={
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
          {group.locked && <Lock className="size-3" aria-label="Locked" />}
          <span title={`${count} tab${count === 1 ? "" : "s"}`}>{count}</span>
          {key && <Kbd className="h-4 min-w-4 text-[10px]">{key}</Kbd>}
        </span>
      }
    >
      <span className={cn(current && "font-medium")}>{group.name}</span>
    </MenuRow>
  );
}

/** Actions on the shown group, each one a palette entry. */
const ACTIONS: { id: string; icon: ReactNode }[] = [
  { id: "new-group", icon: <Plus className="size-3.5" /> },
  { id: "new-group-from-tabs", icon: <Copy className="size-3.5" /> },
  { id: "rename-group", icon: <Pencil className="size-3.5" /> },
  { id: "lock-group", icon: <Lock className="size-3.5" /> },
  { id: "save-group-tabs", icon: <Save className="size-3.5" /> },
  { id: "move-group-left", icon: <ArrowLeft className="size-3.5" /> },
  { id: "move-group-right", icon: <ArrowRight className="size-3.5" /> },
];

/**
 * At the left of the tab bar: the shown group's name, which opens the list of
 * groups. While a project has only Default it is a small button, so nothing
 * gets in the way.
 */
function GroupButton() {
  const groups = useGroups((s) => s.groups);
  const group = useGroups((s) => shownGroup(s));
  const [open, setOpen] = useState(false);
  const only = groups.length <= 1;
  // The keys that work show in the tooltip; Settings can turn a row off.
  useSettings((s) => s.settings.shortcuts);
  const keys = groupKeysText();
  const close = (then: () => void) => () => {
    setOpen(false);
    then();
  };
  const own = group && group.id !== "default";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-group-button
        title={only ? "Tab groups: keep sets of tabs and switch between them" : `Tab group: ${group?.name ?? ""}. Click for all groups${keys ? ` (${keys})` : ""}.`}
        aria-label={only ? "Tab groups" : `Tab group ${group?.name ?? ""}`}
        className={cn(
          "text-muted-foreground hover:bg-background/60 hover:text-foreground data-[popup-open]:bg-background/60 data-[popup-open]:text-foreground flex shrink-0 items-center gap-1.5 border-r text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          only ? "w-8 justify-center" : "max-w-[200px] px-2.5",
        )}
      >
        <Layers className="size-3.5 shrink-0" />
        {!only && (
          <>
            <span className="text-foreground truncate font-medium">{group?.name}</span>
            {group?.locked && <Lock className="size-3 shrink-0" aria-label="Locked" />}
            <ChevronDown className="size-3 shrink-0 opacity-70" />
          </>
        )}
      </PopoverTrigger>
      <PopoverContent className="w-64 p-1" align="start">
        <MenuLabel>Tab groups</MenuLabel>
        {groups.map((g, i) => (
          <GroupRow key={g.id} group={g} number={i + 1} onPick={close(() => openGroup(g))} />
        ))}
        <Separator className={MENU_SEPARATOR} />
        {ACTIONS.filter(({ id }) => available(id)).map(({ id, icon }) => (
          <MenuRow key={id} icon={id === "lock-group" && group?.locked ? <LockOpen className="size-3.5" /> : icon} onClick={close(() => run(id))}>
            {titleOf(commandById(id)!)}
          </MenuRow>
        ))}
        {own && (
          <>
            <Separator className={MENU_SEPARATOR} />
            <MenuRow icon={<Trash2 className="size-3.5" />} onClick={close(() => run("delete-group"))}>
              Delete this group…
            </MenuRow>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Right-click on a tab: close, pin, copy path, Finder, open it to the side
 *  or move it there, and move or copy it to another group or a new one. */
function TabMenu({ fileId, x, y, onClose }: { fileId: string; x: number; y: number; onClose(): void }) {
  const file = useLibrary((s) => s.files[fileId]);
  // A page tab (Settings) has the tab actions, not the file ones.
  const page = getHost().pages?.tabOf(fileId);
  const tab = file ?? (page ? { id: fileId, name: page.name, path: page.name } : undefined);
  const several = useLibrary((s) => s.openTabs.length > 1);
  const pinned = useGroups((s) => s.pinned.includes(fileId));
  const twoSides = useSplit((s) => s.split !== null);
  const groups = useGroups((s) => s.groups);
  const current = useGroups((s) => s.current);
  const others = groups.filter((g) => g.id !== current);
  // An action may move the focus (a name box, the editor), so once one is
  // chosen the closing menu must not take the focus back.
  const chosen = useRef(false);
  const toNew = (move: boolean) => () => {
    chosen.current = true;
    onClose();
    const submit = (name: string) => void tabToNewGroup(tab!, name, move);
    useWindow.getState().show({ kind: "palette", page: { prompt: `Name of the new group for "${tab!.name}"`, value: "", submit } });
  };
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) };
  if (!tab) return null;
  const act = (then: () => void) => () => {
    chosen.current = true;
    onClose();
    then();
  };
  const actions = getHost().fileActions;
  // A project file gets the sidebar's file actions that fit a tab; a list
  // (Open With) and items that can't apply now are left out.
  const fileGroups = file?.folderId
    ? menuFor({ kind: "file", folderId: file.folderId, path: file.path }, "tab")
        .map((group) => group.filter((item) => !item.submenu && !item.disabled))
        .filter((group) => group.length > 0)
    : [];

  const section = (label: string, pick: (g: TabGroup) => void, move: boolean) => (
    <>
      <MenuLabel>{label}</MenuLabel>
      {others.map((g) => (
        <MenuRow key={g.id} icon={g.locked ? <Lock className="size-3" /> : null} onClick={() => (onClose(), pick(g))}>
          {g.name}
        </MenuRow>
      ))}
      <MenuRow icon={<Plus className="size-3.5" />} onClick={toNew(move)}>
        New group…
      </MenuRow>
    </>
  );

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverPositioner anchor={anchor} side="bottom" align="start" sideOffset={2} collisionPadding={6}>
        <PopoverPrimitive.Popup
          data-tab-menu
          finalFocus={() => !chosen.current}
          className={cn(MENU_POPUP, "max-h-[var(--available-height)] w-56 overflow-y-auto")}
        >
          <div className={MENU_TITLE} title={tab.path}>
            {tab.name}
          </div>
          <Separator className={MENU_SEPARATOR} />
          <MenuRow icon={<X className="size-3.5" />} onClick={act(() => void useLibrary.getState().closeTab(fileId))}>
            Close
          </MenuRow>
          {several && (
            <MenuRow icon={null} onClick={act(() => closeOtherTabs(fileId))}>
              Close others
            </MenuRow>
          )}
          {hasTabsToRight(fileId) && (
            <MenuRow icon={<ArrowRightToLine className="size-3.5" />} onClick={act(() => closeTabsToRight(fileId))}>
              Close to the right
            </MenuRow>
          )}
          <Separator className={MENU_SEPARATOR} />
          <MenuRow icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />} onClick={act(() => pinTab(fileId, !pinned))}>
            {pinned ? "Unpin" : "Pin"}
          </MenuRow>
          {isPreview(fileId) && (
            <MenuRow icon={null} onClick={act(() => keepTab(fileId))}>
              Keep open
            </MenuRow>
          )}
          {fileGroups.map((group, i) => (
            <Fragment key={i}>
              <Separator className={MENU_SEPARATOR} />
              {group.map((item) => (
                <MenuRow key={item.id} onClick={act(item.run)}>
                  {item.label}
                </MenuRow>
              ))}
            </Fragment>
          ))}
          {actions && file && !fileGroups.length && (
            <>
              <MenuRow icon={<Copy className="size-3.5" />} onClick={act(() => void actions.copyPath(file))}>
                Copy path
              </MenuRow>
              <MenuRow icon={<FolderOpen className="size-3.5" />} onClick={act(() => void actions.reveal(file))}>
                Show in Finder
              </MenuRow>
            </>
          )}
          <Separator className={MENU_SEPARATOR} />
          <MenuRow icon={<Columns2 className="size-3.5" />} onClick={act(() => void openBeside(fileId))}>
            Open to the side
          </MenuRow>
          {twoSides && (
            <MenuRow icon={<ArrowLeftRight className="size-3.5" />} onClick={act(() => moveTab(fileId, true))}>
              Move tab to the other side
            </MenuRow>
          )}
          <Separator className={MENU_SEPARATOR} />
          {section("Move to group", (g) => moveTabToGroup(tab, g), true)}
          <Separator className={MENU_SEPARATOR} />
          {section("Copy to group", (g) => copyTabToGroup(tab, g), false)}
        </PopoverPrimitive.Popup>
      </PopoverPositioner>
    </Popover>
  );
}

function useTabMarks(): { pinned: readonly string[]; preview: string | null } {
  return { pinned: useGroups((s) => s.pinned), preview: useGroups((s) => s.preview) };
}

/** The palette's tab list. "go-to-tab" also runs for ⌘1…9, so its list is
 *  opened as a page rather than by running it. */
function showAllTabs(): void {
  const page = commandById("go-to-tab")?.page;
  if (page) useWindow.getState().show({ kind: "palette", page: page() });
}

/** At the right of the tab bar while not all tabs fit: lists all of them.
 *  On the side that is not active, that side becomes active first. ⌃Tab
 *  belongs to the window, so only the active side holds it. */
function TabListButton({ overflow, otherSide }: { overflow: boolean; otherSide?: () => void }) {
  return (
    <>
      {overflow && (
        <button
          type="button"
          data-tab-list
          onClick={() => {
            otherSide?.();
            showAllTabs();
          }}
          title="All tabs of this group"
          aria-label="All tabs of this group"
          className="text-muted-foreground hover:bg-background/60 hover:text-foreground flex w-8 shrink-0 items-center justify-center border-l outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <List className="size-3.5" />
        </button>
      )}
      {!otherSide && <TabSwitcher />}
    </>
  );
}

export const groupTabBar: TabBarParts = {
  Start: GroupButton,
  End: TabListButton,
  // An empty group still needs the bar, or there is no way back from it.
  useKeepEmpty: () => useGroups((s) => s.groups.length > 1),
  TabMenu,
  useMarks: useTabMarks,
  keep: keepTab,
  unpin: (id) => pinTab(id, false),
};

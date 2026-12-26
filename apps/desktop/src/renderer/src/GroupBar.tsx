import { useState, type ReactNode } from "react";
import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { ArrowLeft, ArrowLeftRight, ArrowRight, ArrowRightToLine, Check, ChevronDown, Columns2, Copy, FolderOpen, Layers, List, Lock, LockOpen, Pencil, Pin, PinOff, Plus, Save, Trash2, X } from "lucide-react";
import { getHost } from "@/app/host";
import type { TabBarParts } from "@/app/host";
import { useLibrary } from "@/app/store";
import { Kbd } from "@/components/ui/kbd";
import { Popover, PopoverContent, PopoverPositioner, PopoverTrigger } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import type { TabGroup } from "../../shared/contract";
import { commandById, runCommand, titleOf } from "./commands";
import { shownGroup, useGroups } from "./groupState";
import { copyTabToGroup, moveTabToGroup, openGroup, tabToNewGroup } from "./groups";
import { moveTab, openBeside, useSplit } from "./split";
import { closeOtherTabs, closeTabsToRight, hasTabsToRight, isPreview, keepTab, pinTab } from "./tabActions";
import { TabSwitcher } from "./TabSwitcher";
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
  return <div className="text-muted-foreground truncate px-2 py-1 text-[10px] font-semibold uppercase tracking-wider">{children}</div>;
}

function MenuRow({ icon, children, onClick, end }: { icon?: ReactNode; children: ReactNode; onClick: () => void; end?: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent flex h-7 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] outline-none"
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
  return (
    <MenuRow
      icon={current ? <Check className="text-foreground size-3.5" /> : null}
      onClick={onPick}
      end={
        <span className="text-muted-foreground flex shrink-0 items-center gap-1.5 text-[11px] tabular-nums">
          {group.locked && <Lock className="size-3" aria-label="Locked" />}
          <span title={`${count} tab${count === 1 ? "" : "s"}`}>{count}</span>
          {number <= 9 && <Kbd className="h-4 min-w-4 text-[10px]">⌃{number}</Kbd>}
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
  const close = (then: () => void) => () => {
    setOpen(false);
    then();
  };
  const own = group && group.id !== "default";

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-group-button
        title={only ? "Tab groups: keep sets of tabs and switch between them" : `Tab group: ${group?.name ?? ""}. Click for all groups (⌃1…⌃9).`}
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
        <Separator className="my-1" />
        {ACTIONS.filter(({ id }) => available(id)).map(({ id, icon }) => (
          <MenuRow key={id} icon={id === "lock-group" && group?.locked ? <LockOpen className="size-3.5" /> : icon} onClick={close(() => run(id))}>
            {titleOf(commandById(id)!)}
          </MenuRow>
        ))}
        {own && (
          <>
            <Separator className="my-1" />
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
  const several = useLibrary((s) => s.openTabs.length > 1);
  const pinned = useGroups((s) => s.pinned.includes(fileId));
  const twoSides = useSplit((s) => s.split !== null);
  const groups = useGroups((s) => s.groups);
  const current = useGroups((s) => s.current);
  const others = groups.filter((g) => g.id !== current);
  const toNew = (move: boolean) => () => {
    onClose();
    const submit = (name: string) => void tabToNewGroup(file!, name, move);
    useWindow.getState().show({ kind: "palette", page: { prompt: `Name of the new group for "${file!.name}"`, value: "", submit } });
  };
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) };
  if (!file) return null;
  const act = (then: () => void) => () => {
    onClose();
    then();
  };
  const actions = getHost().fileActions;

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
      <PopoverPositioner anchor={anchor} side="bottom" align="start" sideOffset={2}>
        <PopoverPrimitive.Popup
          data-tab-menu
          className="bg-popover text-popover-foreground w-56 rounded-md border p-1 shadow-md outline-hidden"
        >
          <div className="truncate px-2 py-1 text-xs font-medium" title={file.path}>
            {file.name}
          </div>
          <Separator className="my-1" />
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
          <Separator className="my-1" />
          <MenuRow icon={pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />} onClick={act(() => pinTab(fileId, !pinned))}>
            {pinned ? "Unpin" : "Pin"}
          </MenuRow>
          {isPreview(fileId) && (
            <MenuRow icon={null} onClick={act(() => keepTab(fileId))}>
              Keep open
            </MenuRow>
          )}
          {actions && (
            <>
              <MenuRow icon={<Copy className="size-3.5" />} onClick={act(() => void actions.copyPath(file))}>
                Copy path
              </MenuRow>
              <MenuRow icon={<FolderOpen className="size-3.5" />} onClick={act(() => void actions.reveal(file))}>
                Show in Finder
              </MenuRow>
            </>
          )}
          <Separator className="my-1" />
          <MenuRow icon={<Columns2 className="size-3.5" />} onClick={act(() => void openBeside(fileId))}>
            Open to the side
          </MenuRow>
          {twoSides && (
            <MenuRow icon={<ArrowLeftRight className="size-3.5" />} onClick={act(() => moveTab(fileId, true))}>
              Move tab to the other side
            </MenuRow>
          )}
          <Separator className="my-1" />
          {section("Move to group", (g) => moveTabToGroup(file, g), true)}
          <Separator className="my-1" />
          {section("Copy to group", (g) => copyTabToGroup(file, g), false)}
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

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FileIcon } from "@/app/shell/fileIcons";
import { getHost } from "@/app/host";
import { useLibrary } from "@/app/store";
import { MENU_ROW } from "@/components/ui/menu-styles";
import { cn } from "@/lib/utils";
import { moveId, type AddressMove } from "../../shared/rekey";
import { useGroups } from "./groupState";

/**
 * ⌃Tab, as in VS Code: while ⌃ is held each Tab goes one tab further back in
 * the order the tabs were used, and letting go of ⌃ shows the marked one. A
 * quick ⌃Tab goes back to the tab used before. Each group has its own order.
 */

const used = new Map<string, string[]>();

/** The order of use keeps files Filemark renamed or moved. */
export function followTabUse(moves: AddressMove[]): void {
  for (const [group, ids] of used) used.set(group, ids.map((id) => moveId(id, moves)));
}

/** Open tabs of the shown group, the one used last first. */
export function tabsByUse(): string[] {
  const { openTabs } = useLibrary.getState();
  const order = used.get(useGroups.getState().current) ?? [];
  return [...order.filter((id) => openTabs.includes(id)), ...openTabs.filter((id) => !order.includes(id))];
}

/** Notes each tab as it is shown. */
export function trackTabUse(): void {
  useLibrary.subscribe((now, before) => {
    const id = now.activeFileId;
    if (!id || id === before.activeFileId) return;
    const group = useGroups.getState().current;
    used.set(group, [id, ...(used.get(group) ?? []).filter((t) => t !== id)].slice(0, 100));
  });
}

interface Switching {
  order: string[];
  at: number;
  /** Opened from the palette: no ⌃ is held, so Enter or a click picks. */
  sticky: boolean;
}

let open: (sticky: boolean, step: 1 | -1) => void = () => {};

/** For the palette entry: shows the list until a tab is picked. */
export const showTabSwitcher = (): void => open(true, 1);

const isSwitchKey = (e: KeyboardEvent): boolean => e.ctrlKey && !e.metaKey && !e.altKey && e.code === "Tab";

export function TabSwitcher() {
  const [state, setState] = useState<Switching | null>(null);
  const files = useLibrary((s) => s.files);

  useEffect(() => {
    open = (sticky, step) =>
      setState((s) => {
        if (s) return { ...s, at: (s.at + step + s.order.length) % s.order.length };
        const order = tabsByUse();
        return order.length > 1 ? { order, at: (step + order.length) % order.length, sticky } : null;
      });
    // Capture: before the page or a focused control takes Tab.
    const down = (e: KeyboardEvent) => {
      if (!isSwitchKey(e)) return;
      e.preventDefault();
      e.stopPropagation();
      open(false, e.shiftKey ? -1 : 1);
    };
    window.addEventListener("keydown", down, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      open = () => {};
    };
  }, []);

  useEffect(() => {
    if (!state) return;
    const pick = (id: string | undefined) => {
      setState(null);
      if (id) void useLibrary.getState().setActive(id);
    };
    const keys = (e: KeyboardEvent) => {
      if (isSwitchKey(e)) return;
      const move = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (e.type === "keyup" && e.key === "Control" && !state.sticky) pick(state.order[state.at]);
      else if (e.type === "keyup") return;
      else if (e.key === "Escape") pick(undefined);
      else if (e.key === "Enter") pick(state.order[state.at]);
      else if (move) setState({ ...state, at: (state.at + move + state.order.length) % state.order.length });
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    // A ⌃ let go outside the window would leave the list open.
    const blur = () => setState(null);
    window.addEventListener("keydown", keys, true);
    window.addEventListener("keyup", keys, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("keyup", keys, true);
      window.removeEventListener("blur", blur);
    };
  }, [state]);

  if (!state) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-24" onMouseDown={() => setState(null)}>
      <div
        role="listbox"
        aria-label="Tabs by last use"
        data-tab-switcher
        className="bg-popover text-popover-foreground w-96 max-w-[90vw] rounded-md border p-1 shadow-lg"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="text-muted-foreground px-2 py-1 text-[11px]">{state.sticky ? "Tabs by last use: Enter shows one" : "Tabs by last use: let go of ⌃ to show one"}</div>
        {state.order.slice(0, 20).map((id, i) => {
          // A page (Settings) is a tab too.
          const page = getHost().pages?.tabOf(id);
          const file = files[id] ?? (page && { name: page.name, path: "" });
          if (!file) return null;
          const Icon = page?.Icon;
          return (
            <button
              key={id}
              type="button"
              role="option"
              aria-selected={i === state.at}
              onClick={() => {
                setState(null);
                void useLibrary.getState().setActive(id);
              }}
              className={cn(MENU_ROW, i === state.at ? "bg-accent text-accent-foreground" : "hover:bg-accent/60")}
            >
              {Icon ? <Icon className="text-muted-foreground size-3.5 shrink-0" /> : <FileIcon name={file.name} className="size-3.5" />}
              <span className="truncate">{file.name}</span>
              <span className="text-muted-foreground ml-auto min-w-0 truncate text-[11px]">{dirOf(file.path)}</span>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

const dirOf = (path: string): string => path.slice(0, Math.max(0, path.lastIndexOf("/")));

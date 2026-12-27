import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { ChevronRight } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { Popover, PopoverPositioner } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { MENU_KEYS, MENU_POPUP, MENU_ROW, MENU_ROW_ACTIVE, MENU_SEPARATOR, MENU_TITLE } from "@/components/ui/menu-styles";
import { cn } from "@/lib/utils";
import type { TreeMenuItem } from "../../host/treeFiles";

/**
 * A right-click menu at a point, as in VS Code: arrow keys, Home and End,
 * a letter for the next item starting with it, Enter to choose, Escape to
 * close. Tab and ⇧Tab move inside it, so the focus never leaves an open menu.
 * When it closes, the focus goes back to `back`.
 */
export function TreeMenu({
  x,
  y,
  groups,
  title,
  back,
  onClose,
}: {
  x: number;
  y: number;
  groups: TreeMenuItem[][];
  title?: string;
  back: HTMLElement | null;
  onClose(): void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  // An action may move the focus (the name box, the editor), so once one is
  // chosen the closing menu must not take the focus back.
  const chosen = useRef(false);
  const [anchor] = useState(() => ({ getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }));
  // A list of choices shown in place of the menu (Open With), and its name.
  const [sub, setSub] = useState<{ label: string; items: TreeMenuItem[] } | null>(null);
  const shown = sub ? [sub.items] : groups.filter((g) => g.length > 0);
  useEffect(() => {
    if (sub) items()[0]?.focus();
  }, [sub]);

  const items = (): HTMLButtonElement[] => [...(popup.current?.querySelectorAll<HTMLButtonElement>("button[data-menu-item]:not([aria-disabled=true])") ?? [])];
  const move = (by: number | "first" | "last") => {
    const list = items();
    if (!list.length) return;
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const next = by === "first" ? 0 : by === "last" ? list.length - 1 : at === -1 ? (by > 0 ? 0 : list.length - 1) : (at + by + list.length) % list.length;
    list[next]!.focus();
  };
  const onKey = (e: React.KeyboardEvent) => {
    const key = e.key;
    if (key === "ArrowDown" || (key === "Tab" && !e.shiftKey)) move(1);
    else if (key === "ArrowUp" || (key === "Tab" && e.shiftKey)) move(-1);
    else if (key === "ArrowLeft" && sub) setSub(null);
    else if (key === "ArrowRight" && !sub && document.activeElement instanceof HTMLButtonElement && document.activeElement.dataset.submenu !== undefined) document.activeElement.click();
    else if (key === "Home") move("first");
    else if (key === "End") move("last");
    else if (key.length === 1 && key !== " " && !e.metaKey && !e.ctrlKey) {
      // The next item whose name starts with the letter.
      const list = items();
      const at = list.indexOf(document.activeElement as HTMLButtonElement);
      for (let i = 1; i <= list.length; i++) {
        const item = list[(at + i) % list.length]!;
        if (item.dataset.menuLabel!.toLowerCase().startsWith(key.toLowerCase())) {
          item.focus();
          break;
        }
      }
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const choose = (item: TreeMenuItem) => {
    if (item.disabled) return;
    if (item.submenu) {
      void item.submenu().then((list) => setSub({ label: item.label, items: list }));
      return;
    }
    chosen.current = true;
    onClose();
    back?.focus({ preventScroll: true });
    item.run();
  };

  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverPositioner anchor={anchor} side="bottom" align="start" sideOffset={2} collisionPadding={6}>
        <PopoverPrimitive.Popup
          ref={popup}
          data-tree-menu
          role="menu"
          aria-label={sub?.label ?? title ?? "Actions"}
          initialFocus={() => items()[0] ?? popup.current}
          finalFocus={() => (chosen.current ? false : back)}
          onKeyDown={onKey}
          className={cn(MENU_POPUP, "max-h-[var(--available-height)] w-60 overflow-y-auto")}
        >
          {(sub || title) && (
            <>
              <div className={MENU_TITLE} title={sub?.label ?? title}>
                {sub?.label ?? title}
              </div>
              <Separator className={MENU_SEPARATOR} />
            </>
          )}
          {shown.map((group, g) => (
            <Fragment key={group[0]!.id}>
              {g > 0 && <Separator className={MENU_SEPARATOR} />}
              {group.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-menu-item={item.id}
                  data-menu-label={item.label}
                  data-submenu={item.submenu ? "" : undefined}
                  aria-haspopup={item.submenu ? "menu" : undefined}
                  aria-disabled={item.disabled || undefined}
                  tabIndex={-1}
                  onClick={() => choose(item)}
                  className={cn(
                    MENU_ROW,
                    item.disabled ? "text-muted-foreground/60 cursor-default" : MENU_ROW_ACTIVE,
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.keys && <span className={MENU_KEYS}>{item.keys}</span>}
                  {item.submenu && <ChevronRight className="text-muted-foreground size-3.5 shrink-0" aria-hidden />}
                </button>
              ))}
            </Fragment>
          ))}
        </PopoverPrimitive.Popup>
      </PopoverPositioner>
    </Popover>
  );
}

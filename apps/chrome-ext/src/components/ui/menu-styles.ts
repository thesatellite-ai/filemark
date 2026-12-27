/**
 * One look for every menu (right-click, "…" and dropdown lists), as compact as
 * a VS Code menu. A new menu takes its classes from here, so all stay the same
 * height.
 */
export const MENU_POPUP = "bg-popover text-popover-foreground rounded-md border p-1 shadow-md outline-hidden";
/** One row: 22px high, whatever icon or key it holds. The arrow, not the hand, as in every Mac menu. */
export const MENU_ROW = "flex cursor-default h-[22px] w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] leading-4 outline-none [&_svg]:max-h-3.5 [&_svg]:max-w-3.5";
export const MENU_ROW_ACTIVE = "hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground";
export const MENU_TITLE = "text-muted-foreground truncate px-2 py-0.5 text-[11px] font-medium";
export const MENU_LABEL = "text-muted-foreground truncate px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider";
export const MENU_SEPARATOR = "my-[3px]";
export const MENU_KEYS = "text-muted-foreground shrink-0 text-[11px] tracking-wide";

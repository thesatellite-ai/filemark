import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Search } from "lucide-react";
import { Popover, PopoverPositioner } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { MENU_KEYS, MENU_POPUP, MENU_ROW, MENU_ROW_ACTIVE, MENU_SEPARATOR, MENU_TITLE } from "@/components/ui/menu-styles";
import { cn } from "@/lib/utils";

/** Where a folder's right-click menu opens, and for which folder. */
export interface FolderMenuAt {
  folderId: string;
  /** "" for the project folder itself. */
  dir: string;
  name: string;
  x: number;
  y: number;
}

/** A sidebar folder's right-click menu, at the pointer. Only where the host
 *  can search in a folder. */
export function FolderMenu({ at, onSearch, onClose }: { at: FolderMenuAt; onSearch(): void; onClose(): void }) {
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x: at.x, y: at.y, width: 0, height: 0 }) };
  return (
    <Popover open onOpenChange={(open) => !open && onClose()}>
      <PopoverPositioner anchor={anchor} side="bottom" align="start" sideOffset={2}>
        <PopoverPrimitive.Popup data-folder-menu finalFocus={false} className={cn(MENU_POPUP, "w-56")}>
          <div className={MENU_TITLE} title={at.name}>
            {at.name}
          </div>
          <Separator className={MENU_SEPARATOR} />
          <button
            type="button"
            onClick={() => {
              onClose();
              onSearch();
            }}
            className={cn(MENU_ROW, MENU_ROW_ACTIVE)}
          >
            <Search className="text-muted-foreground size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">Search in this folder</span>
            <span className={MENU_KEYS}>⇧⌥F</span>
          </button>
        </PopoverPrimitive.Popup>
      </PopoverPositioner>
    </Popover>
  );
}

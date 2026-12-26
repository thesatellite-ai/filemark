import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { Search } from "lucide-react";
import { Popover, PopoverPositioner } from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";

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
        <PopoverPrimitive.Popup data-folder-menu finalFocus={false} className="bg-popover text-popover-foreground w-56 rounded-md border p-1 shadow-md outline-hidden">
          <div className="truncate px-2 py-1 text-xs font-medium" title={at.name}>
            {at.name}
          </div>
          <Separator className="my-1" />
          <button
            type="button"
            onClick={() => {
              onClose();
              onSearch();
            }}
            className="hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent flex h-7 w-full items-center gap-2 rounded-sm px-2 text-left text-[13px] outline-none"
          >
            <Search className="text-muted-foreground size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate">Search in this folder</span>
            <span className="text-muted-foreground shrink-0 text-[11px]">⇧⌥F</span>
          </button>
        </PopoverPrimitive.Popup>
      </PopoverPositioner>
    </Popover>
  );
}

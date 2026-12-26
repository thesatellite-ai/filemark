import { resolveFileLink } from "@/app/sourceTarget";
import { useLibrary } from "@/app/store";
import { openExternal } from "./host";
import { useWindow } from "./windowState";

/** One place for every link in the window, whatever component drew it: web
 *  links go to the browser, links to files open in a tab. */
export function handleLinks(): void {
  const onClick = (e: MouseEvent): void => {
    if (e.type === "auxclick" && e.button !== 1) return;
    const link = (e.target as Element | null)?.closest?.("a[href]");
    const href = link?.getAttribute("href");
    if (!href || href.startsWith("#")) return;
    if (/^(https?|mailto):/i.test(href)) {
      e.preventDefault();
      openExternal(href);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return; // blob: downloads and the like
    e.preventDefault();
    e.stopPropagation();
    const { files, activeFileId, openLocation } = useLibrary.getState();
    const from = activeFileId ? files[activeFileId] : undefined;
    const found = from && resolveFileLink(href, from, files);
    if (found) void openLocation(found.file.id, { heading: found.heading });
    else useWindow.getState().notify(`There is no file "${href}" that Filemark can show in this folder.`);
  };
  document.addEventListener("click", onClick, true);
  document.addEventListener("auxclick", onClick, true);
}

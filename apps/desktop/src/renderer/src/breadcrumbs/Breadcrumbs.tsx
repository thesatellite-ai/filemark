import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { ChevronRight, CornerLeftUp, Hash } from "lucide-react";
import { FileIcon } from "@/app/shell/fileIcons";
import { create } from "zustand";
import { topBlocks } from "@filemark/core";
import { cn } from "@/lib/utils";
import { getHost } from "@/app/host";
import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import { revealFolded, useReadingHeading } from "../reading";
import { headingLevel, pageOf, shownPage } from "../reading/page";
import type { TreeTarget } from "@/app/host/treeFiles";
import { TreeMenu } from "@/app/shell/tree/TreeMenu";
import { menuFor } from "../tree/fileTree";
import { entriesOf, filterEntries, folderName, hiddenDirs, isPart, parentOf, partsOf, placeOf, type Entry, type Part, type Place } from "./crumbs";

/** Asks the shown breadcrumbs to take the keyboard (the palette command). */
export const useBreadcrumbs = create<{ focusRequest: number }>(() => ({ focusRequest: 0 }));
export const focusBreadcrumbs = (): void => useBreadcrumbs.setState((s) => ({ focusRequest: s.focusRequest + 1 }));

/** Rows the list shows at most before it scrolls. */
const LIST_MAX_PX = 320;
/** The list's width (w-72) and its gap from the window's edge. */
const LIST_PX = 288;
const EDGE_PX = 4;
/** Rows drawn at most; typing narrows the rest down. */
const MAX_ROWS = 500;

type DirPart = Extract<Part, { kind: "dir" }>;

type Source = { kind: "place"; place: Place } | { kind: "hidden"; dirs: DirPart[] } | { kind: "headings" };

interface Menu {
  /** Index of the part the list hangs from, in the drawn line. */
  at: number;
  source: Source;
  filter: string;
  cursor: number;
}

type Row =
  | { kind: "up"; label: string; place: Place }
  | (Entry & { current: boolean })
  | { kind: "heading"; label: string; level: number; el: HTMLElement; current: boolean };

/** A drawn part: one crumb, the "…" of hidden directories, or the heading. */
type Drawn = { kind: "part"; part: Part } | { kind: "more"; dirs: DirPart[] } | { kind: "heading"; label: string; title: string };

/** The document's headings that start sections, folded ones too. */
function headingsOf(fileId: string, box: HTMLElement | null | undefined): HTMLElement[] {
  // The pane's own document; one pane: the shown one.
  const page = box ? pageOf(box) : shownPage();
  if (!page?.body || page.fileId !== fileId) return [];
  return topBlocks(page.body).filter((el): el is HTMLElement => headingLevel(el) > 0);
}

/** The file or folder a part stands for, for its file actions menu. */
function targetOfPart(part: Part): TreeTarget | null {
  if (!getHost().sidebar?.files) return null;
  if (part.kind === "folder") return { kind: "folder", folderId: part.folder.id, path: "" };
  if (part.kind === "dir") return { kind: "folder", folderId: part.folderId, path: part.dir };
  return part.file.folderId ? { kind: "file", folderId: part.file.folderId, path: part.file.path } : null;
}

function openFile(id: string): void {
  const parts = getHost().sidebar;
  if (parts) parts.open(id, "preview");
  else void useLibrary.getState().setActive(id);
}

function goToHeading(heading: HTMLElement): void {
  revealFolded(heading);
  heading.scrollIntoView({ block: "start" });
}

/**
 * The line above the document: project folder › directories › file › the
 * heading being read. Each part opens a list of its neighbours. `fileId` is
 * the pane's file, so each pane can have its own line.
 */
export function Breadcrumbs({ fileId, box }: { fileId: string | null; box?: HTMLElement | null }) {
  const shown = useSettings((s) => s.settings.breadcrumbs);
  const file = useLibrary((s) => (fileId ? s.files[fileId] : undefined));
  const folders = useLibrary((s) => s.folders);
  // The section being read in the pane's box, as the reading place marks it.
  // Without a box (one pane), the box that shows this file.
  const heading = useReadingHeading((s) => (box ? s.byBox.get(box) : [...s.byBox.values()].find((h) => h.fileId === fileId)));
  const headingText = heading?.text ?? "";
  const headingPath = heading ? [...heading.parents, heading].map((h) => h.text).join(" › ") : "";

  const line = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [hide, setHide] = useState(0);
  // Every directory hidden and still too long: the file and heading names shrink.
  const [squeeze, setSqueeze] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  // The file actions menu of a part (right-click, ⇧F10), where the host has them.
  const [actions, setActions] = useState<{ x: number; y: number; target: TreeTarget; label: string; back: HTMLElement } | null>(null);

  const parts = useMemo(() => (file ? partsOf(file, folders) : []), [file, folders]);
  const dirs = useMemo(() => parts.filter((p): p is DirPart => p.kind === "dir"), [parts]);
  const key = `${parts.map((p) => p.title).join("|")}#${headingText}`;

  // Long paths shorten in the middle: hide one more directory each pass
  // until the line fits. Starts again when the path or the width changes.
  useLayoutEffect(() => {
    setHide(0);
    setSqueeze(false);
  }, [key, width]);
  useLayoutEffect(() => {
    const el = line.current;
    if (!el || squeeze || el.scrollWidth <= el.clientWidth + 1) return;
    if (hide < dirs.length) setHide(hide + 1);
    else setSqueeze(true);
  }, [hide, squeeze, key, width, dirs.length]);

  useEffect(() => {
    const el = line.current;
    if (!el) return;
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, [shown, file]);

  const drawn = useMemo<Drawn[]>(() => {
    const hidden = new Set<Part>(hiddenDirs(dirs.length, hide).map((i) => dirs[i]!));
    const out: Drawn[] = [];
    for (const part of parts) {
      if (!hidden.has(part)) out.push({ kind: "part", part });
      else if (out.at(-1)?.kind !== "more") out.push({ kind: "more", dirs: dirs.filter((p) => hidden.has(p)) });
    }
    if (headingText) out.push({ kind: "heading", label: headingText, title: headingPath });
    return out;
  }, [parts, dirs, hide, headingText, headingPath]);

  // A new file closes the list.
  useEffect(() => setMenu(null), [fileId]);

  const buttons = (): HTMLButtonElement[] => [...(line.current?.querySelectorAll<HTMLButtonElement>("button[data-crumb]") ?? [])];

  const focusRequest = useBreadcrumbs((s) => s.focusRequest);
  const seenRequest = useRef(focusRequest);
  useEffect(() => {
    if (focusRequest === seenRequest.current) return;
    seenRequest.current = focusRequest;
    buttons().at(-1)?.focus();
  }, [focusRequest]);

  // A click anywhere else closes the list.
  useEffect(() => {
    if (!menu) return;
    const away = (e: MouseEvent): void => {
      if (!root.current?.contains(e.target as Node)) setMenu(null);
    };
    document.addEventListener("mousedown", away, true);
    return () => document.removeEventListener("mousedown", away, true);
  }, [menu]);

  if (!shown || !file) return null;

  const sourceOf = (d: Drawn): Source => {
    if (d.kind === "heading") return { kind: "headings" };
    if (d.kind === "more") return { kind: "hidden", dirs: d.dirs };
    const place = placeOf(d.part);
    // With one folder, its list is what it holds: a list of one says nothing.
    if (place.kind === "folders" && d.part.kind === "folder" && Object.keys(folders).length === 1) {
      return { kind: "place", place: { kind: "dir", folderId: d.part.folder.id, dir: "" } };
    }
    return { kind: "place", place };
  };

  const rowsOf = (m: Menu): Row[] => {
    const filter = (rows: Row[]): Row[] => filterEntries(rows, m.filter);
    if (m.source.kind === "headings") {
      return filter(headingsOf(file.id, box).map((el) => ({ kind: "heading", label: el.textContent?.trim() ?? "", level: headingLevel(el), el, current: !!heading && el.id === heading.id && el.textContent?.trim() === heading.text })));
    }
    if (m.source.kind === "hidden") {
      return filter(m.source.dirs.map((p) => ({ ...p, current: false })));
    }
    const { place } = m.source;
    const rows: Row[] = entriesOf(place, Object.values(useLibrary.getState().files), folders).map((e) => ({ ...e, current: parts.some((p) => isPart(e, p)) }));
    const up = parentOf(place, Object.keys(folders).length);
    const upLabel = up?.kind === "dir" ? (up.dir.split("/").pop() || folderName(folders[up.folderId]!)) : "All folders";
    return [...(up && !m.filter ? [{ kind: "up", label: upLabel, place: up } as Row] : []), ...filter(rows)];
  };

  const open = (at: number): void => {
    const d = drawn[at];
    if (!d) return;
    const next: Menu = { at, source: sourceOf(d), filter: "", cursor: 0 };
    const current = rowsOf(next).findIndex((r) => "current" in r && r.current);
    setMenu({ ...next, cursor: Math.max(0, current) });
  };

  const allRows = menu ? rowsOf(menu) : [];
  const rows = allRows.slice(0, MAX_ROWS);

  const goInto = (place: Place): void => setMenu((m) => m && { ...m, source: { kind: "place", place }, filter: "", cursor: 0 });

  const closeMenu = (focusPart: boolean): void => {
    const at = menu?.at;
    setMenu(null);
    if (focusPart && at !== undefined) buttons()[at]?.focus();
  };

  const choose = (row: Row | undefined): void => {
    if (!row) return;
    if (row.kind === "up") return goInto(row.place);
    if (row.kind === "folder") return goInto({ kind: "dir", folderId: row.id, dir: "" });
    if (row.kind === "dir") return goInto({ kind: "dir", folderId: row.folderId, dir: row.dir });
    setMenu(null);
    if (row.kind === "file") openFile(row.id);
    else goToHeading(row.el);
  };

  const onListKey = (e: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (!menu) return;
    const move = (to: number): void => setMenu({ ...menu, cursor: Math.max(0, Math.min(rows.length - 1, to)) });
    const row = rows[menu.cursor];
    if (e.key === "ArrowDown") move(menu.cursor + 1);
    else if (e.key === "ArrowUp") move(menu.cursor - 1);
    else if (e.key === "Home" && !menu.filter) move(0);
    else if (e.key === "End" && !menu.filter) move(rows.length - 1);
    else if (e.key === "Enter") choose(row);
    else if (e.key === "ArrowRight" && row && row.kind !== "file" && row.kind !== "heading" && row.kind !== "up") choose(row);
    else if (e.key === "ArrowLeft" && !menu.filter && rows[0]?.kind === "up") choose(rows[0]);
    else if (e.key === "Escape") closeMenu(true);
    else if (e.key === "Tab") closeMenu(false);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const onPartKey = (e: ReactKeyboardEvent<HTMLButtonElement>, at: number): void => {
    const all = buttons();
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") all[Math.max(0, Math.min(all.length - 1, at + (e.key === "ArrowRight" ? 1 : -1)))]?.focus();
    else if (e.key === "Home") all[0]?.focus();
    else if (e.key === "End") all.at(-1)?.focus();
    else if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") open(at);
    // Back to the page, the way Esc leaves the search panel.
    else if (e.key === "Escape") (e.currentTarget as HTMLElement).blur();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const anchor = menu ? buttons()[menu.at] : undefined;
  const left = anchor && root.current ? anchor.getBoundingClientRect().left - root.current.getBoundingClientRect().left : 0;

  return (
    <div ref={root} className="bg-background relative z-20 shrink-0 border-b">
      <nav ref={line} aria-label="Breadcrumbs" className="flex h-7 items-center overflow-hidden whitespace-nowrap px-2 text-[12px]">
        {drawn.map((d, i) => {
          const label = d.kind === "more" ? "…" : d.kind === "heading" ? d.label : d.part.label;
          const title = d.kind === "more" ? d.dirs.map((p) => p.label).join("/") : d.kind === "heading" ? d.title : d.part.title;
          const last = i === drawn.length - 1;
          const fileName = d.kind === "part" && d.part.kind === "file" ? d.part.label : null;
          return (
            <span key={`${i}:${label}`} className={cn("flex items-center", squeeze && (d.kind === "heading" || (d.kind === "part" && d.part.kind === "file")) ? "min-w-0" : "shrink-0")}>
              {i > 0 && <ChevronRight aria-hidden className="text-muted-foreground/60 mx-0.5 size-3 shrink-0" />}
              <button
                type="button"
                data-crumb=""
                title={title}
                aria-haspopup="listbox"
                aria-expanded={menu?.at === i}
                onClick={() => (menu?.at === i ? setMenu(null) : open(i))}
                onContextMenu={(e) => {
                  const target = d.kind === "part" ? targetOfPart(d.part) : null;
                  if (!target) return;
                  e.preventDefault();
                  setMenu(null);
                  setActions({ x: e.clientX, y: e.clientY, target, label, back: e.currentTarget });
                }}
                onKeyDown={(e) => {
                  // ⇧F10 or the menu key: the same menu as a right-click.
                  const target = d.kind === "part" ? targetOfPart(d.part) : null;
                  if (target && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
                    e.preventDefault();
                    const box = e.currentTarget.getBoundingClientRect();
                    setMenu(null);
                    return setActions({ x: box.left, y: box.bottom, target, label, back: e.currentTarget });
                  }
                  onPartKey(e, i);
                }}
                className={cn(
                  "hover:bg-accent hover:text-foreground focus-visible:ring-ring/50 flex min-w-0 max-w-[16rem] items-center gap-1 rounded-sm px-1 py-0.5 outline-none focus-visible:ring-2",
                  last || menu?.at === i ? "text-foreground" : "text-muted-foreground",
                  menu?.at === i && "bg-accent",
                )}
              >
                {d.kind === "heading" && <Hash aria-hidden className="size-3 shrink-0 opacity-70" />}
                {fileName !== null && <FileIcon name={fileName} className="size-3" />}
                <span className="truncate">{label}</span>
              </button>
            </span>
          );
        })}
      </nav>
      {actions && (
        <TreeMenu x={actions.x} y={actions.y} groups={menuFor(actions.target, "crumb")} title={actions.label} back={actions.back} onClose={() => setActions(null)} />
      )}
      {menu && (
        <div
          className="bg-popover text-popover-foreground absolute top-full z-30 mt-0.5 flex w-72 flex-col rounded-md border shadow-md"
          style={{ left: Math.max(EDGE_PX, Math.min(left, (root.current?.clientWidth ?? 0) - LIST_PX - EDGE_PX)) }}
        >
          <input
            autoFocus
            value={menu.filter}
            onChange={(e) => setMenu({ ...menu, filter: e.target.value, cursor: 0 })}
            onKeyDown={onListKey}
            placeholder="Type to filter"
            aria-label="Filter the list"
            aria-controls="fm-crumb-list"
            spellCheck={false}
            className="h-7 border-b bg-transparent px-2 text-[12px] outline-none"
          />
          <ul id="fm-crumb-list" role="listbox" aria-label="Neighbours" className="overflow-y-auto py-1" style={{ maxHeight: LIST_MAX_PX }}>
            {rows.length === 0 && <li className="text-muted-foreground px-2 py-1 text-[12px]">Nothing here has that name.</li>}
            {rows.map((row, i) => {
              const Icon = row.kind === "up" ? CornerLeftUp : row.kind === "heading" ? Hash : null;
              return (
                <li
                  key={`${row.kind}:${row.kind === "heading" ? i : row.label}:${i}`}
                  role="option"
                  aria-selected={i === menu.cursor}
                  title={"title" in row ? row.title : row.label}
                  ref={(el) => {
                    if (el && i === menu.cursor) el.scrollIntoView({ block: "nearest" });
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(row)}
                  onMouseMove={() => i !== menu.cursor && setMenu({ ...menu, cursor: i })}
                  className={cn(
                    "flex h-[22px] cursor-default items-center gap-1.5 px-2 text-[12px]",
                    i === menu.cursor && "bg-accent text-accent-foreground",
                    "current" in row && row.current && "font-semibold",
                  )}
                  style={row.kind === "heading" ? { paddingLeft: 8 + (row.level - 1) * 12 } : undefined}
                >
                  {Icon ? <Icon aria-hidden className="text-muted-foreground size-3 shrink-0" /> : <FileIcon name={row.label} folder={row.kind !== "file"} className="size-3" />}
                  <span className="truncate">{row.kind === "up" ? `Up to ${row.label}` : row.label}</span>
                  {(row.kind === "dir" || row.kind === "folder") && <ChevronRight aria-hidden className="text-muted-foreground ml-auto size-3 shrink-0" />}
                </li>
              );
            })}
            {allRows.length > rows.length && (
              <li className="text-muted-foreground px-2 py-1 text-[12px]">{(allRows.length - rows.length).toLocaleString()} more: type to narrow the list.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}

import {
  Check,
  ClipboardCopy,
  ExternalLink,
  Eye,
  FileCode2,
  FolderOpen,
  GitBranch,
  Images,
  MoreHorizontal,
  Share2,
  Sparkles,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { getHost } from "../host";
import { useLibrary, viewOfFile, type LibraryFile } from "../store";
import { getImageSaver } from "@filemark/core";
import { exportShownImages } from "../imageExport";
import { openInPlayground, type ShareResult } from "../playground";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Separator } from "@/components/ui/separator";
import { MENU_LABEL, MENU_ROW, MENU_ROW_ACTIVE, MENU_SEPARATOR } from "@/components/ui/menu-styles";
import { cn } from "@/lib/utils";

/** How long a button says what happened before it goes back to its label. */
const DONE_NOTE_MS = 1500;
const FAILED_NOTE_MS = 2500;

/**
 * File actions menu. Rendered as a Popover (not DropdownMenu) because the
 * Base UI Menu primitive in basecn requires a specific structure that kept
 * tripping error #31; Popover is simpler and gives us a plain action list.
 *
 * Actions:
 *  - Toggle rendered ↔ raw view
 *  - Export all images (diagrams, charts, pictures) as PNG or SVG
 *  - Copy file path / URL
 *  - Open in VS Code / Cursor / Windsurf (requires file:// source)
 *  - Reveal in Finder (requires file:// source; opens parent dir in new tab)
 */
export function FileActions({ file }: { file: LibraryFile }) {
  const viewMode = useLibrary((s) => viewOfFile(s, file.id));
  const setViewMode = useLibrary((s) => s.setViewMode);
  const folder = useLibrary((s) =>
    file.folderId ? s.folders[file.folderId] : null
  );
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [shareState, setShareState] = useState<
    "idle" | "encoding" | ShareResult
  >("idle");

  const absolutePath = resolveAbsolutePath(file, folder?.rootPath);
  const hasAbsolute = absolutePath !== null;
  const isMarkdown = ["md", "mdx", "markdown"].includes(file.ext.toLowerCase());

  const hostActions = getHost().fileActions;
  const close = () => setOpen(false);

  const copyPath = async () => {
    const target = absolutePath ?? file.path;
    try {
      if (hostActions) await hostActions.copyPath(file);
      else await navigator.clipboard.writeText(target);
      setCopied(true);
      setTimeout(() => setCopied(false), DONE_NOTE_MS);
    } catch {
      /* ignore */
    }
  };

  const shareToPlayground = async () => {
    setShareState("encoding");
    const result = await openInPlayground(file);
    setShareState(result);
    setTimeout(
      () => {
        setShareState("idle");
        if (result === "copied") close();
      },
      result === "copied" ? DONE_NOTE_MS : FAILED_NOTE_MS,
    );
  };

  const openIn = (scheme: "vscode" | "cursor" | "windsurf") => {
    if (!absolutePath) return;
    close();
    window.location.href = `${scheme}://file${absolutePath}`;
  };

  const revealInFinder = () => {
    if (!hasAbsolute) return;
    close();
    // Finder can't be triggered from the browser directly. Opening the
    // parent directory as file:// in a new tab shows the Chrome directory
    // listing; from there the user can right-click → Reveal in Finder. It
    // also serves as a "path confirmation" — the listing URL is the folder.
    const abs = absolutePath!;
    const parent = abs.substring(0, abs.lastIndexOf("/") + 1);
    window.open(`file://${encodeURI(parent)}`, "_blank");
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        className={cn(
          "hover:bg-accent hover:text-accent-foreground inline-flex size-7 items-center justify-center rounded-md text-sm outline-none transition-colors focus-visible:ring-ring/50 focus-visible:ring-2"
        )}
        aria-label="File actions"
        title="File actions"
      >
        <MoreHorizontal className="size-4" />
      </PopoverTrigger>
      <PopoverContent className="w-56 p-1" align="end">
        <SectionLabel>{file.name}</SectionLabel>
        <Separator className={MENU_SEPARATOR} />

        <ActionRow
          icon={viewMode === "raw" ? <Sparkles className="size-4" /> : <FileCode2 className="size-4" />}
          onClick={() => {
            setViewMode(viewMode === "raw" ? "rendered" : "raw");
            close();
          }}
        >
          {viewMode === "raw" ? "View rendered" : "View raw source"}
        </ActionRow>

        {/* GitHub-flavored preview — markdown files only. Shows how the doc
            renders on GitHub (plain GFM, no filemark components). */}
        {isMarkdown && (
          <ActionRow
            icon={
              viewMode === "github" ? (
                <Sparkles className="size-4" />
              ) : (
                <GitBranch className="size-4" />
              )
            }
            onClick={() => {
              setViewMode(viewMode === "github" ? "rendered" : "github");
              close();
            }}
          >
            {viewMode === "github"
              ? "Exit GitHub preview"
              : "GitHub preview"}
          </ActionRow>
        )}

        {viewMode !== "raw" && getImageSaver() && (
          <>
            <Separator className={MENU_SEPARATOR} />
            {(["png", "svg"] as const).map((format) => (
              <ActionRow
                key={format}
                icon={<Images className="size-4" />}
                onClick={() => {
                  close();
                  void exportShownImages(format);
                }}
              >
                Export all images ({format.toUpperCase()})
              </ActionRow>
            ))}
          </>
        )}

        <Separator className={MENU_SEPARATOR} />

        <ActionRow
          icon={copied ? <Check className="size-4 text-green-500" /> : <ClipboardCopy className="size-4" />}
          onClick={copyPath}
        >
          {copied ? "Copied" : `Copy ${absolutePath ? "path" : "name"}`}
        </ActionRow>

        {isMarkdown && (
          <>
            <Separator className={MENU_SEPARATOR} />
            <ActionRow
              icon={
                shareState === "copied" ? (
                  <Check className="size-4 text-green-500" />
                ) : shareState === "too-large" || shareState === "error" ? (
                  <Eye className="size-4 text-amber-500" />
                ) : (
                  <Share2 className="size-4" />
                )
              }
              onClick={shareToPlayground}
              disabled={shareState === "encoding"}
            >
              <span className="flex flex-1 items-center gap-1.5">
                {shareState === "copied"
                  ? "URL copied + tab opened"
                  : shareState === "too-large"
                    ? "Too large to share via URL"
                    : shareState === "error"
                      ? "Couldn't read file"
                      : shareState === "encoding"
                        ? "Encoding…"
                        : "Open in playground"}
                {shareState === "idle" && (
                  <ExternalLink className="text-muted-foreground size-3" />
                )}
              </span>
            </ActionRow>
          </>
        )}

        {hostActions ? (
          <>
            <Separator className={MENU_SEPARATOR} />
            <ActionRow
              icon={<FileCode2 className="size-4" />}
              onClick={() => {
                close();
                void hostActions.openInEditor(file);
              }}
            >
              Open in editor
            </ActionRow>
            <ActionRow
              icon={<FolderOpen className="size-4" />}
              onClick={() => {
                close();
                void hostActions.reveal(file);
              }}
            >
              Show in Finder
            </ActionRow>
          </>
        ) : (
          <>
            <Separator className={MENU_SEPARATOR} />
            <SectionLabel>Open in editor</SectionLabel>

            <ActionRow icon={<FileCode2 className="size-4" />} disabled={!hasAbsolute} onClick={() => openIn("vscode")}>
              VS Code
            </ActionRow>
            <ActionRow icon={<FileCode2 className="size-4" />} disabled={!hasAbsolute} onClick={() => openIn("cursor")}>
              Cursor
            </ActionRow>
            <ActionRow icon={<FileCode2 className="size-4" />} disabled={!hasAbsolute} onClick={() => openIn("windsurf")}>
              Windsurf
            </ActionRow>

            <Separator className={MENU_SEPARATOR} />

            <ActionRow icon={<FolderOpen className="size-4" />} disabled={!hasAbsolute} onClick={revealInFinder}>
              Reveal in Finder
            </ActionRow>

            {!hasAbsolute && (
              <>
                <Separator className={MENU_SEPARATOR} />
                <div className="text-muted-foreground flex items-start gap-1.5 px-2 py-1.5 text-[11px] leading-snug">
                  <Eye className="mt-0.5 size-3 shrink-0" />
                  <span>
                    {folder
                      ? <>Set the folder's absolute path in the sidebar to enable these actions.</>
                      : <>Open via a <code className="bg-muted rounded px-0.5">file://</code> URL or pick a folder to enable these.</>}
                  </span>
                </div>
              </>
            )}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className={MENU_LABEL}>
      {children}
    </div>
  );
}

function ActionRow({
  children,
  icon,
  onClick,
  disabled,
}: {
  children: ReactNode;
  icon: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        MENU_ROW,
        MENU_ROW_ACTIVE,
        "disabled:pointer-events-none disabled:opacity-50",
      )}
    >
      <span className="text-muted-foreground">{icon}</span>
      {children}
    </button>
  );
}

function resolveAbsolutePath(
  file: LibraryFile,
  folderRootPath: string | undefined
): string | null {
  // 1. file:// intercepted files carry the full URL.
  if (file.sourceUrl && file.sourceUrl.startsWith("file://")) {
    try {
      return decodeURIComponent(new URL(file.sourceUrl).pathname);
    } catch {
      /* fall through */
    }
  }
  // 2. Folder files combine the folder's user-provided root with their relative path.
  if (folderRootPath && file.folderId && file.path) {
    const root = folderRootPath.replace(/\/+$/, "");
    const rel = file.path.replace(/^\/+/, "");
    return `${root}/${rel}`;
  }
  return null;
}

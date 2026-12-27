import {
  File,
  FileBraces,
  FileCode,
  FileCog,
  FileDatabase,
  FileImage,
  FileKey,
  FileLock,
  FileSpreadsheet,
  FileTerminal,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  type LucideIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import "./fileIcons.css";

/**
 * The one place that decides a file's icon and colour, wherever a file or
 * folder shows: the tree, tabs, quick open, search results, breadcrumbs.
 *
 * Each tone is a colour token in fileIcons.css with a light and a dark value,
 * so the theme decides the shade and every place reads the same.
 */

/** The colours an icon can take; "plain" is the muted text colour. */
export type IconTone =
  | "blue"
  | "violet"
  | "indigo"
  | "sky"
  | "cyan"
  | "teal"
  | "green"
  | "lime"
  | "yellow"
  | "amber"
  | "orange"
  | "red"
  | "pink"
  | "folder"
  | "plain";

export interface IconLook {
  Icon: LucideIcon;
  tone: IconTone;
}

const look = (Icon: LucideIcon, tone: IconTone): IconLook => ({ Icon, tone });

const MARKDOWN = look(FileText, "blue");
const MDX = look(FileText, "violet");
const JSON_FILE = look(FileBraces, "amber");
const TABLE = look(FileSpreadsheet, "green");
const SQL = look(FileDatabase, "cyan");
const SCHEMA = look(FileDatabase, "teal");
const TYPESCRIPT = look(FileCode, "sky");
const JAVASCRIPT = look(FileCode, "yellow");
const STYLE = look(FileCode, "indigo");
const HTML = look(FileCode, "orange");
const CONFIG = look(FileCog, "pink");
const GO = look(FileCode, "cyan");
const PYTHON = look(FileCode, "blue");
const RUST = look(FileCode, "orange");
const SHELL = look(FileTerminal, "lime");
const IMAGE = look(FileImage, "pink");
const LOCK = look(FileLock, "plain");
const ENV = look(FileKey, "yellow");
const GIT = look(GitBranch, "red");
const OTHER = look(File, "plain");
const TEXT = look(FileText, "plain");

/** By file extension, lower case, without the dot. */
const BY_EXT: Record<string, IconLook> = {
  md: MARKDOWN,
  markdown: MARKDOWN,
  mdx: MDX,
  json: JSON_FILE,
  jsonc: JSON_FILE,
  json5: JSON_FILE,
  csv: TABLE,
  tsv: TABLE,
  sql: SQL,
  prisma: SCHEMA,
  dbml: SCHEMA,
  ts: TYPESCRIPT,
  tsx: TYPESCRIPT,
  mts: TYPESCRIPT,
  cts: TYPESCRIPT,
  js: JAVASCRIPT,
  jsx: JAVASCRIPT,
  mjs: JAVASCRIPT,
  cjs: JAVASCRIPT,
  css: STYLE,
  scss: STYLE,
  less: STYLE,
  html: HTML,
  htm: HTML,
  yaml: CONFIG,
  yml: CONFIG,
  toml: CONFIG,
  ini: CONFIG,
  go: GO,
  py: PYTHON,
  rs: RUST,
  sh: SHELL,
  bash: SHELL,
  zsh: SHELL,
  fish: SHELL,
  png: IMAGE,
  jpg: IMAGE,
  jpeg: IMAGE,
  gif: IMAGE,
  webp: IMAGE,
  avif: IMAGE,
  bmp: IMAGE,
  ico: IMAGE,
  svg: IMAGE,
  lock: LOCK,
  env: ENV,
  txt: TEXT,
  log: TEXT,
};

/** Whole names that win over their extension. */
const BY_NAME: Record<string, IconLook> = {
  "package-lock.json": LOCK,
  "pnpm-lock.yaml": LOCK,
  "yarn.lock": LOCK,
  "bun.lockb": LOCK,
  "go.sum": LOCK,
  ".gitignore": GIT,
  ".gitattributes": GIT,
  ".gitmodules": GIT,
  ".gitkeep": GIT,
  ".git-blame-ignore-revs": GIT,
};

/** The icon and colour of a file, by its name. */
export function fileIconOf(name: string): IconLook {
  const lower = name.slice(name.lastIndexOf("/") + 1).toLowerCase();
  const named = BY_NAME[lower];
  if (named) return named;
  // .env, .env.local, .env.production: secrets, whatever comes after.
  if (lower === ".env" || lower.startsWith(".env.")) return ENV;
  const dot = lower.lastIndexOf(".");
  if (dot === -1) return OTHER;
  return BY_EXT[lower.slice(dot + 1)] ?? OTHER;
}

/** The icon and colour of a folder, open or closed. */
export function folderIconOf(open: boolean): IconLook {
  return look(open ? FolderOpen : Folder, "folder");
}

/** The colour of a tone, as a CSS value. */
export const toneColor = (tone: IconTone): string => (tone === "plain" ? "var(--muted-foreground)" : `var(--fv-icon-${tone})`);

/**
 * A file's (or with `folder`, a folder's) icon in its colour. The caller
 * gives the size, as before, so rows keep their height.
 */
export function FileIcon({ name, folder, open = false, className, style }: { name: string; folder?: boolean; open?: boolean; className?: string; style?: CSSProperties }) {
  const { Icon, tone } = folder ? folderIconOf(open) : fileIconOf(name);
  return <Icon className={cn("shrink-0", className)} style={{ color: toneColor(tone), ...style }} data-icon-tone={tone} aria-hidden />;
}

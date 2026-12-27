import type { WebContents } from "electron";
import type { Project } from "../shared/contract";
import { isRenderable } from "./fileRules";
import { log } from "./log";
import { foldersContaining } from "./match";
import { openOutside } from "./screen";
import { fromPage } from "./ui/acting";
import { APP_URL } from "./rendererProtocol";

const WEB = new Set(["http:", "https:", "mailto:"]);
/** The editors in the file menu open files through these links. */
const EDITORS = new Set(["vscode:", "cursor:", "windsurf:"]);
/** A page can hold a data: link of any size. */
const LOGGED_LINK_CHARS = 200;

export function isWebUrl(url: string): boolean {
  try {
    return WEB.has(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** The page never leaves the app. Links go to the system instead, and only
 *  kinds we know. */
export function guardNavigation(contents: WebContents, project: () => Project | undefined): void {
  const follow = (raw: string): void => {
    if (isWebUrl(raw) || isEditorLink(raw, project())) void fromPage(contents, () => openOutside(raw));
    else log("warn", `Blocked a link of an unknown kind: ${raw.slice(0, LOGGED_LINK_CHARS)}`);
  };
  contents.on("will-navigate", (event) => {
    if (sameApp(event.url)) return;
    event.preventDefault();
    follow(event.url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    follow(url);
    return { action: "deny" };
  });
}

const sameApp = (url: string): boolean => url.split(/[?#]/)[0] === APP_URL;

function isEditorLink(raw: string, project: Project | undefined): boolean {
  try {
    const url = new URL(raw);
    if (!project || !EDITORS.has(url.protocol) || url.host !== "file") return false;
    const path = decodeURIComponent(url.pathname);
    return isRenderable(path) && foldersContaining([project], path).length > 0;
  } catch {
    return false;
  }
}

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { OpenWithApp } from "../../shared/requests/edit";

/** Asks macOS which apps open the file, default first. Reads only; nothing opens. */
const APPS_FOR = `
ObjC.import("AppKit");
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const ws = $.NSWorkspace.sharedWorkspace;
  const first = ws.URLForApplicationToOpenURL(url);
  const def = first.isNil() ? "" : first.path.js;
  const all = ws.URLsForApplicationsToOpenURL(url);
  const out = [];
  for (let i = 0; i < all.count; i++) {
    const path = all.objectAtIndex(i).path.js;
    out.push({ path, name: $.NSFileManager.defaultManager.displayNameAtPath(path).js.replace(/\\.app$/, ""), isDefault: path === def });
  }
  return JSON.stringify(out);
}`;

const MAX_APPS = 30;

export async function appsFor(path: string): Promise<OpenWithApp[]> {
  const { stdout } = await promisify(execFile)("/usr/bin/osascript", ["-l", "JavaScript", "-e", APPS_FOR, path], { timeout: 10_000 });
  const apps = JSON.parse(stdout) as OpenWithApp[];
  const unique = apps.filter((a, i) => apps.findIndex((b) => b.path === a.path) === i);
  return unique.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name)).slice(0, MAX_APPS);
}

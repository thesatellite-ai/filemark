import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { UserError } from "../errors";

/**
 * Finds git and gh. Started from the Dock, the app has none of the folders a
 * shell adds to PATH, so the usual places are looked at too.
 */

const USUAL = ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin", join(homedir(), ".local/bin"), join(homedir(), ".nix-profile/bin"), "/run/current-system/sw/bin", "/usr/bin", "/bin"];

export interface Tools {
  /** The folders to look in, best first. */
  dirs: string[];
}

export const usualTools = (env: NodeJS.ProcessEnv = process.env): Tools => ({
  dirs: [...new Set([...(env.PATH ?? "").split(delimiter).filter(isAbsolute), ...USUAL])],
});

function find(tools: Tools, name: string): string | null {
  for (const dir of tools.dirs) {
    const path = join(dir, name);
    try {
      if (!statSync(path).isFile()) continue;
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      /* not here */
    }
  }
  return null;
}

export const findGh = (tools: Tools): string | null => find(tools, "gh");

/** On a Mac without Apple's command line tools, /usr/bin/git only opens a
 *  window that offers to install them. That must not happen from here. */
const isStandIn = (path: string): Promise<boolean> =>
  process.platform !== "darwin" || path !== "/usr/bin/git" ? Promise.resolve(false) : new Promise((done) => execFile("/usr/bin/xcode-select", ["-p"], (err) => done(err !== null)));

export async function findGit(tools: Tools): Promise<string> {
  const path = find(tools, "git");
  if (path && !(await isStandIn(path))) return path;
  const other = path ? find({ dirs: tools.dirs.filter((d) => d !== "/usr/bin") }, "git") : null;
  if (other) return other;
  throw new UserError("not_supported", "Folders from GitHub need git, and it is not on this Mac. Install it with: xcode-select --install");
}

/** What programs started from here see as PATH: git may start ssh or a credential helper. */
export const pathOf = (tools: Tools): string => tools.dirs.join(delimiter);

// The window's pages use the built packages (packages/*/dist), not their
// source. An app packed from an old build shows old viewer code, so packing
// stops when a package's source is newer than its build, or the pages are
// older than a package build.
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const packages = join(dirname(fileURLToPath(import.meta.url)), "../../../packages");

/** Newest change time of a file, or of the files under a folder. */
function newest(dir) {
  if (!statSync(dir).isDirectory()) return statSync(dir).mtimeMs;
  let time = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    time = Math.max(time, entry.isDirectory() ? newest(path) : statSync(path).mtimeMs);
  }
  return time;
}

/** Throws with what to run when a package build is stale, or when `made`
 *  (the pages, or a packed app) was made before the newest package build. */
export function checkFreshPackages(made) {
  const stale = [];
  let newestBuild = 0;
  for (const name of readdirSync(packages)) {
    const src = join(packages, name, "src");
    const dist = join(packages, name, "dist");
    if (!existsSync(src)) continue;
    const built = existsSync(dist) ? newest(dist) : 0;
    if (newest(src) > built) stale.push(name);
    newestBuild = Math.max(newestBuild, built);
  }
  if (stale.length) throw new Error(`These packages changed after their last build: ${stale.join(", ")}. Run: pnpm -w build:packages, then build the pages again.`);
  if (made && newest(made) < newestBuild) throw new Error(`${made} is older than the package builds. Build the pages again (pnpm build:renderer) and pack.`);
}
